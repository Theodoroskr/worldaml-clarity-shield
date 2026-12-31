import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export interface HumanVerificationValue {
  token: string;
  answer: string;
}

interface HumanVerificationFieldProps {
  value: HumanVerificationValue;
  onChange: (next: HumanVerificationValue) => void;
  error?: string | null;
  resetKey?: number;
  id?: string;
}

const HumanVerificationField = ({
  value,
  onChange,
  error,
  resetKey = 0,
  id = "human-verification-answer",
}: HumanVerificationFieldProps) => {
  const [question, setQuestion] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(true);
  const [loadFailed, setLoadFailed] = useState<boolean>(false);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const loadChallenge = useCallback(async () => {
    setLoading(true);
    setLoadFailed(false);
    try {
      const res = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/submit-form?action=challenge`,
        {
          method: "GET",
          headers: { apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY },
        },
      );
      if (!res.ok) throw new Error("Challenge load failed");
      const data = await res.json();
      if (typeof data?.question === "string" && typeof data?.token === "string") {
        setQuestion(data.question);
        onChangeRef.current({ token: data.token, answer: "" });
      } else {
        throw new Error("Invalid challenge");
      }
    } catch {
      setLoadFailed(true);
      setQuestion("");
      onChangeRef.current({ token: "", answer: "" });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadChallenge();
  }, [loadChallenge, resetKey]);

  return (
    <div className="rounded-lg border border-divider bg-surface-subtle p-4 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={id} className="flex items-center gap-2 text-body-sm font-semibold text-navy">
          <ShieldCheck className="h-4 w-4 text-teal shrink-0" />
          Quick security check <span className="text-destructive">*</span>
        </Label>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => void loadChallenge()}
          disabled={loading}
          className="h-7 px-2 text-xs text-text-secondary hover:text-navy"
        >
          <RefreshCw className={`h-3.5 w-3.5 mr-1 ${loading ? "animate-spin" : ""}`} />
          New question
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <span className="text-body-sm font-medium text-navy min-w-[120px]">
          {loading ? "Loading question…" : loadFailed ? "Couldn't load question" : question}
        </span>
        <Input
          id={id}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          placeholder="Answer"
          value={value.answer}
          onChange={(e) => onChange({ token: value.token, answer: e.target.value })}
          disabled={loading || loadFailed}
          className="w-28 bg-background"
          maxLength={6}
          aria-invalid={!!error}
        />
      </div>

      {error && (
        <p role="alert" className="text-body-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
};

export default HumanVerificationField;