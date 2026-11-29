import prisma from "@/lib/db";
import { TaskPriority } from "@prisma/client";
import { SessionUser } from "@/server/auth/session";
import { canManageTask } from "@/server/authorization/policies";
import { createTask } from "./tasks-service";
import { logAudit } from "@/lib/audit";

export interface TaskTemplateItemInput {
  title: string;
  description: string;
  priority?: TaskPriority;
  category?: string;
  dueOffsetDays?: number | null;
  acceptanceCriteria?: string | null;
}

export async function listTaskTemplates(user: SessionUser, organizationId: string) {
  const allowed = await canManageTask(user, organizationId);
  if (!allowed) throw new Error("Unauthorized to view task templates.");

  return prisma.taskTemplate.findMany({
    where: { organizationId },
    include: {
      createdBy: { select: { id: true, name: true } },
      items: { orderBy: { sortOrder: "asc" } },
    },
    orderBy: { createdAt: "desc" },
  });
}

export async function createTaskTemplate(
  user: SessionUser,
  organizationId: string,
  input: { title: string; description?: string | null; items: TaskTemplateItemInput[] }
) {
  const allowed = await canManageTask(user, organizationId);
  if (!allowed) throw new Error("Unauthorized to create task templates.");
  if (!input.title.trim()) throw new Error("Template title is required.");
  if (!input.items.length) throw new Error("At least one checklist task item is required.");

  const template = await prisma.taskTemplate.create({
    data: {
      organizationId,
      title: input.title.trim(),
      description: input.description?.trim() || null,
      createdById: user.id,
      items: {
        create: input.items.map((item, idx) => ({
          title: item.title.trim(),
          description: item.description.trim(),
          priority: item.priority || TaskPriority.NORMAL,
          category: item.category?.trim() || "Onboarding",
          dueOffsetDays: typeof item.dueOffsetDays === "number" ? item.dueOffsetDays : null,
          acceptanceCriteria: item.acceptanceCriteria?.trim() || null,
          sortOrder: idx,
        })),
      },
    },
    include: {
      createdBy: { select: { id: true, name: true } },
      items: { orderBy: { sortOrder: "asc" } },
    },
  });

  await logAudit({
    organizationId,
    actorId: user.id,
    action: "TASK_TEMPLATE_CREATED",
    targetType: "TaskTemplate",
    targetId: template.id,
    metadata: { title: template.title, itemCount: template.items.length },
  });

  return template;
}

export async function applyTaskTemplate(
  user: SessionUser,
  organizationId: string,
  templateId: string,
  target: { cohortId?: string | null; assigneeIds?: string[] }
) {
  const allowed = await canManageTask(user, organizationId, target.cohortId ?? undefined);
  if (!allowed) throw new Error("Unauthorized to apply task templates.");

  const template = await prisma.taskTemplate.findFirst({
    where: { id: templateId, organizationId },
    include: { items: { orderBy: { sortOrder: "asc" } } },
  });
  if (!template) throw new Error("Task template not found in this organization.");

  const now = Date.now();
  const createdTasks = [];

  for (const item of template.items) {
    const dueAt =
      typeof item.dueOffsetDays === "number"
        ? new Date(now + item.dueOffsetDays * 24 * 60 * 60 * 1000)
        : null;

    const task = await createTask(user, {
      organizationId,
      cohortId: target.cohortId || null,
      title: item.title,
      description: item.description,
      priority: item.priority,
      category: item.category,
      acceptanceCriteria: item.acceptanceCriteria,
      dueAt,
      assigneeIds: target.assigneeIds || [],
    });
    createdTasks.push(task);
  }

  await logAudit({
    organizationId,
    actorId: user.id,
    action: "TASK_TEMPLATE_APPLIED",
    targetType: "TaskTemplate",
    targetId: template.id,
    metadata: {
      cohortId: target.cohortId || null,
      assigneeCount: target.assigneeIds?.length || 0,
      tasksCreated: createdTasks.length,
    },
  });

  return createdTasks;
}
