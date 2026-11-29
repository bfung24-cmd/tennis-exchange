"use client";
/**
 * Supabase Auth: email + password, or a one-time email link. On sign-up a
 * database trigger creates the trader and queues a starting test balance,
 * which the matching engine credits a moment later.
 */
import { useRouter } from "next/navigation";
import { useState } from "react";
import { isRemote } from "@/lib/backend/config";
import { supabase } from "@/lib/backend/supabase-client";
import { useExchange } from "@/lib/store/exchange-store";
import { Segmented } from "@/components/ui/primitives";

type Mode = "SIGN_IN" | "SIGN_UP" | "LINK";

export function LoginForm() {
  const router = useRouter();
  const session = useExchange((s) => s.session);
  const [mode, setMode] = useState<Mode>("SIGN_IN");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  if (!isRemote) {
    return (
      <Shell>
        <p className="text-sm text-ink-2">
          Sign-in is available when the app is connected to Supabase. This deployment runs the in-browser demo, where you can switch between
          test accounts from the top bar.
        </p>
      </Shell>
    );
  }
  if (session) {
    return (
      <Shell>
        <p className="text-sm">Signed in as {session.email}.</p>
        <button onClick={() => router.push("/")} className="mt-4 h-11 w-full rounded-[var(--radius-control)] bg-brand text-sm font-semibold text-on-brand hover:bg-brand-hover">
          Go to markets
        </button>
      </Shell>
    );
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    const auth = supabase().auth;
    const redirect = typeof window !== "undefined" ? window.location.origin : undefined;
    try {
      if (mode === "SIGN_IN") {
        const { error } = await auth.signInWithPassword({ email, password });
        if (error) throw error;
        router.push("/");
      } else if (mode === "SIGN_UP") {
        const { data, error } = await auth.signUp({ email, password, options: { data: { display_name: name || undefined }, emailRedirectTo: redirect } });
        if (error) throw error;
        if (data.session) router.push("/");
        else setMessage({ tone: "ok", text: "Check your email to confirm your account, then sign in." });
      } else {
        const { error } = await auth.signInWithOtp({ email, options: { emailRedirectTo: redirect } });
        if (error) throw error;
        setMessage({ tone: "ok", text: `We sent a sign-in link to ${email}.` });
      }
    } catch (err) {
      setMessage({ tone: "error", text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell>
      <Segmented<Mode>
        label="Sign-in method"
        value={mode}
        onChange={(m) => {
          setMode(m);
          setMessage(null);
        }}
        className="mb-4 flex w-full [&>button]:flex-1"
        options={[
          { value: "SIGN_IN", label: "Sign in" },
          { value: "SIGN_UP", label: "Create account" },
          { value: "LINK", label: "Email link" },
        ]}
      />
      <form onSubmit={submit} className="space-y-3">
        {mode === "SIGN_UP" && <Field label="Display name" value={name} onChange={setName} autoComplete="nickname" />}
        <Field label="Email" type="email" value={email} onChange={setEmail} autoComplete="email" required />
        {mode !== "LINK" && (
          <Field
            label="Password"
            type="password"
            value={password}
            onChange={setPassword}
            autoComplete={mode === "SIGN_UP" ? "new-password" : "current-password"}
            required
            minLength={8}
          />
        )}
        <button disabled={busy} className="h-11 w-full rounded-[var(--radius-control)] bg-brand text-sm font-semibold text-on-brand hover:bg-brand-hover disabled:opacity-50">
          {busy ? "Working…" : mode === "SIGN_IN" ? "Sign in" : mode === "SIGN_UP" ? "Create account" : "Send sign-in link"}
        </button>
      </form>
      {message && <p className={message.tone === "ok" ? "mt-3 text-xs text-yes" : "mt-3 text-xs text-no"}>{message.text}</p>}
      {mode === "SIGN_UP" && <p className="mt-4 text-[11px] text-ink-3">New accounts start with $10,000 of test USDC. No real money is involved.</p>}
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex justify-center px-3 py-12 md:py-20">
      <section className="w-full max-w-sm overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface shadow-[var(--shadow-lift)]">
        <div className="court-stripes h-2" aria-hidden />
        <div className="p-6">
        <h1 className="font-display mb-1 text-[30px] leading-tight font-medium">Sign in</h1>
        <p className="mb-5 text-xs text-ink-2">Trade tennis match contracts against other people.</p>
        {children}
        </div>
      </section>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  ...rest
}: { label: string; value: string; onChange: (v: string) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange">) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-ink-2">{label}</span>
      <input
        {...rest}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-10 w-full rounded-[var(--radius-control)] border border-line bg-surface px-3 text-sm focus:border-brand"
      />
    </label>
  );
}
