import { sendGmailMessage } from "@/features/integrations/gmail-service";
import { isOrgGmailConnected } from "@/lib/email/evaluation-mailer";
import { DigestDeliveryStatus } from "@prisma/client";

export interface WeeklyDigestEmailInput {
  organizationId: string;
  to: string;
  subject: string;
  html: string;
  text: string;
}

export interface WeeklyDigestEmailResult {
  status: DigestDeliveryStatus;
  provider: "ORG_GMAIL" | "RESEND_API" | "LOCAL_PREVIEW";
  sentAt: Date | null;
  errorMessage: string | null;
}

export interface WeeklyDigestAdapter {
  readonly provider: "ORG_GMAIL" | "RESEND_API" | "LOCAL_PREVIEW";
  send(input: WeeklyDigestEmailInput): Promise<WeeklyDigestEmailResult>;
}

export class GmailWeeklyDigestAdapter implements WeeklyDigestAdapter {
  readonly provider = "ORG_GMAIL" as const;

  async send(input: WeeklyDigestEmailInput): Promise<WeeklyDigestEmailResult> {
    try {
      await sendGmailMessage({
        orgId: input.organizationId,
        to: input.to,
        subject: input.subject,
        html: input.html,
        text: input.text,
      });
      return {
        status: DigestDeliveryStatus.SENT,
        provider: this.provider,
        sentAt: new Date(),
        errorMessage: null,
      };
    } catch (err) {
      const safeMsg = err instanceof Error ? err.message.slice(0, 300) : "Gmail delivery failed";
      return {
        status: DigestDeliveryStatus.FAILED,
        provider: this.provider,
        sentAt: null,
        errorMessage: safeMsg,
      };
    }
  }
}

export class ConfiguredProviderDigestAdapter implements WeeklyDigestAdapter {
  readonly provider = "RESEND_API" as const;

  constructor(
    private readonly apiKey: string,
    private readonly fromAddress: string
  ) {}

  async send(input: WeeklyDigestEmailInput): Promise<WeeklyDigestEmailResult> {
    try {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: this.fromAddress,
          to: [input.to],
          subject: input.subject,
          html: input.html,
          text: input.text,
        }),
        signal: AbortSignal.timeout(10000),
      });

      if (!response.ok) {
        return {
          status: DigestDeliveryStatus.FAILED,
          provider: this.provider,
          sentAt: null,
          errorMessage: `Email provider responded with HTTP ${response.status}`,
        };
      }

      return {
        status: DigestDeliveryStatus.SENT,
        provider: this.provider,
        sentAt: new Date(),
        errorMessage: null,
      };
    } catch (err) {
      const safeMsg =
        err instanceof Error
          ? err.message.replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]").slice(0, 300)
          : "Email provider request failed";
      return {
        status: DigestDeliveryStatus.FAILED,
        provider: this.provider,
        sentAt: null,
        errorMessage: safeMsg,
      };
    }
  }
}

export class LocalPreviewWeeklyDigestAdapter implements WeeklyDigestAdapter {
  readonly provider = "LOCAL_PREVIEW" as const;

  async send(input: WeeklyDigestEmailInput): Promise<WeeklyDigestEmailResult> {
    if (process.env.NODE_ENV !== "production" && process.env.NODE_ENV !== "test") {
      console.log(`[Weekly Digest Preview] To: ${input.to} | Subject: ${input.subject}`);
    }
    return {
      status: DigestDeliveryStatus.PREVIEWED,
      provider: this.provider,
      sentAt: null,
      errorMessage: null,
    };
  }
}

export function resolveWeeklyDigestAdapter(
  orgSettings: unknown,
  emailEnabled: boolean
): WeeklyDigestAdapter {
  if (!emailEnabled) {
    return new LocalPreviewWeeklyDigestAdapter();
  }
  if (isOrgGmailConnected(orgSettings)) {
    return new GmailWeeklyDigestAdapter();
  }
  const apiKey = process.env.EMAIL_PROVIDER_API_KEY?.trim();
  if (apiKey) {
    const fromAddress = process.env.EMAIL_FROM?.trim() || "notifications@opensourcehq.local";
    return new ConfiguredProviderDigestAdapter(apiKey, fromAddress);
  }
  return new LocalPreviewWeeklyDigestAdapter();
}
