"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { AlertCircle, CheckCircle2, Loader2, MailCheck } from "lucide-react";

function VerifyEmailContent() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token");

  const [status, setStatus] = useState<"idle" | "verifying" | "verified" | "sent" | "error">(
    token ? "verifying" : "idle"
  );
  const [message, setMessage] = useState<string>("");

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/auth/verify-email", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token }),
        });
        const data = await res.json();
        if (cancelled) return;
        if (!res.ok) {
          setStatus("error");
          setMessage(data.error?.message || "Verification failed.");
          return;
        }
        setStatus("verified");
        setMessage(data.message || "Email verified.");
      } catch {
        if (!cancelled) {
          setStatus("error");
          setMessage("Network error while verifying email.");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token]);

  const handleResend = async () => {
    setStatus("verifying");
    try {
      const res = await fetch("/api/auth/verify-email", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        setStatus("error");
        setMessage(data.error?.message || "Could not send verification email.");
        return;
      }
      setStatus(data.alreadyVerified ? "verified" : "sent");
      setMessage(data.message || "Verification email sent.");
    } catch {
      setStatus("error");
      setMessage("Failed to send verification email.");
    }
  };

  return (
    <div className="min-h-screen bg-background bg-grid-mesh flex flex-col justify-center items-center px-4 py-12">
      <Card className="w-full max-w-md shadow-xl border-border/80">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <MailCheck className="w-5 h-5 text-primary" />
            Email verification
          </CardTitle>
          <CardDescription className="text-xs">
            Confirm your email address for OpenSourceHQ notifications and recovery.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {status === "verifying" && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Processing verification...</span>
            </div>
          )}
          {status === "verified" && (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{message}</span>
            </div>
          )}
          {status === "sent" && (
            <div className="rounded-lg border border-primary/30 bg-primary/10 p-3 text-xs text-primary flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{message}</span>
            </div>
          )}
          {status === "error" && (
            <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{message}</span>
            </div>
          )}
          {status === "idle" && (
            <Button onClick={handleResend} className="w-full">
              Send verification email
            </Button>
          )}
          <div className="pt-2 border-t border-border/50 text-center">
            <Link href="/login" className="text-xs text-muted-foreground hover:text-foreground">
              Continue to sign in
            </Link>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

export default function VerifyEmailPage() {
  return (
    <React.Suspense
      fallback={
        <div className="min-h-screen bg-background flex items-center justify-center">
          <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
        </div>
      }
    >
      <VerifyEmailContent />
    </React.Suspense>
  );
}

