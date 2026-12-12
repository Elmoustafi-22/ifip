"use client";

import { useState, useEffect, Suspense } from "react";
import Image from "next/image";
import Link from "next/link";
import RegistrationSupportFooter from "@/components/RegistrationSupportFooter";
import { useSearchParams } from "next/navigation";
import {
  HiEye,
  HiEyeSlash,
  HiEnvelope,
  HiLockClosed,
  HiCheckCircle,
  HiArrowRightOnRectangle,
} from "react-icons/hi2";
import { setPassword as setPasswordApi, getTokenInfo } from "@/lib/api/auth";

// ── Password strength checker ──────────────────────────────────────────
function checkRequirements(pw: string) {
  return {
    length: pw.length >= 8,
    uppercase: /[A-Z]/.test(pw),
    number: /[0-9]/.test(pw),
    special: /[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?]/.test(pw),
  };
}

function RequirementRow({ met, label }: { met: boolean; label: string }) {
  return (
    <li className={`flex items-center gap-2 text-xs transition-colors ${met ? "text-green-600" : "text-on-surface-variant/60"}`}>
      <HiCheckCircle className={`w-4 h-4 shrink-0 transition-colors ${met ? "text-green-500" : "text-outline-variant/50"}`} />
      {label}
    </li>
  );
}

// ── Inner component (uses useSearchParams — must be inside Suspense) ───
function SetPasswordInner() {
  const params = useSearchParams();
  const token = params.get("token") ?? "";

  const [email, setEmail] = useState("");
  const [role, setRole] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [loading, setLoading] = useState(false);
  const [tokenLoading, setTokenLoading] = useState(true);
  const [tokenError, setTokenError] = useState("");
  const [submitError, setSubmitError] = useState("");
  const [checkPassword, setCheckPassword] = useState(false);
  const [success, setSuccess] = useState(false);
  const [signInRequired, setSignInRequired] = useState(false);

  const [termsAccepted, setTermsAccepted] = useState(false);

  const reqs = checkRequirements(password);
  const allReqsMet = Object.values(reqs).every(Boolean);
  const passwordsMatch = password === confirm && confirm.length > 0;

  const isPartner = role === "partner";

  // Decode the token client-side to extract the email for display (UX only — never trusted server-side)
  useEffect(() => {
    if (!token) {
      setTokenError("No token found in this link. Please use the link from your confirmation email.");
      setTokenLoading(false);
      return;
    }
    try {
      const payload = JSON.parse(atob(token.split(".")[1]));
      if (payload.purpose !== "set-password") throw new Error("wrong purpose");

      if (payload.email) {
        setEmail(payload.email);
        if (payload.role) {
          setRole(payload.role);
          setTokenLoading(false);
        } else {
          // If role is missing from token payload, fetch it
          getTokenInfo(token)
            .then((data) => {
              if (data.role) setRole(data.role);
            })
            .finally(() => {
              setTokenLoading(false);
            });
        }
      } else {
        // Fallback for older tokens: fetch user email & role from backend
        getTokenInfo(token)
          .then((data) => {
            setEmail(data.email);
            if (data.role) setRole(data.role);
          })
          .catch(() => {
            setEmail("Your Registered Email");
          })
          .finally(() => {
            setTokenLoading(false);
          });
      }
    } catch {
      setTokenError("This link is invalid or has expired. Please request a new one from your confirmation email or contact support.");
      setTokenLoading(false);
    }
  }, [token]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError("");
    setCheckPassword(false);
    if (!allReqsMet) { setSubmitError("Your password does not meet all security requirements."); return; }
    if (!passwordsMatch) { setSubmitError("Passwords do not match."); return; }
    if (!termsAccepted) { setSubmitError("Please acknowledge and accept the terms to proceed."); return; }

    setLoading(true);
    try {
      const result = await setPasswordApi(token, password);
      setSignInRequired(result.signInRequired === true);
      setSuccess(true);
    } catch (err: unknown) {
      if (err instanceof Error && "isNetworkError" in err && err.isNetworkError === true) {
        setCheckPassword(true);
        setSubmitError("We couldn't confirm whether your password was set. Try signing in with the new password. If it doesn't work, return here or request a password reset link.");
      } else {
        setSubmitError(err instanceof Error ? err.message : "Unable to set your password. Try again.");
      }
    } finally {
      setLoading(false);
    }
  };

  // ── Success state ──
  if (success) {
    return (
      <div className="w-full max-w-[460px] bg-[#ffffff] rounded-[18px] border border-[#cbd8e8] p-5 sm:p-8 flex flex-col items-center gap-4 text-center">
        <div className="w-16 h-16 rounded-full bg-green-50 border border-green-200 flex items-center justify-center">
          <HiCheckCircle className="w-9 h-9 text-green-500" />
        </div>
        <h1 className="font-display text-3xl leading-tight tracking-tight text-[#101f3f] sm:text-4xl">Your password is set</h1>
        <Link href={signInRequired ? "/login" : isPartner ? "/partner-portal" : "/dashboard"} className="inline-flex min-h-[50px] w-full items-center justify-center rounded-[9px] bg-[#101f3f] px-5 text-sm font-semibold text-white hover:bg-[#24395f]">{signInRequired ? "Continue to sign in" : "Continue"}</Link>
      </div>
    );
  }

  // ── Token error state ──
  if (!tokenLoading && tokenError) {
    return (
      <div className="w-full max-w-[460px] bg-[#ffffff] rounded-[18px] border border-[#cbd8e8] p-5 sm:p-8 flex flex-col items-center gap-4 text-center">
        <div className="w-16 h-16 rounded-full bg-red-50 border border-red-200 flex items-center justify-center">
          <HiLockClosed className="w-8 h-8 text-red-400" />
        </div>
        <h1 className="font-display text-3xl leading-tight tracking-tight text-[#101f3f] sm:text-4xl">This link is unavailable</h1>
        <p className="text-sm text-on-surface-variant max-w-sm">{tokenError}</p>
        <Link href="/forgot-password" className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold text-vibrant-blue hover:text-primary">
          Request a new password link →
        </Link>
        <Link href="/login" className="text-sm text-on-surface-variant hover:text-primary transition-colors">
          ← Sign in
        </Link>
      </div>
    );
  }

  return (
    <div className="w-full max-w-[460px] bg-[#ffffff] rounded-[18px] border border-[#cbd8e8] overflow-hidden">

      <div className="p-5 sm:p-8">
        {/* Logo */}
        <div className="flex flex-col items-center mb-8">
          <Image
            src="/images/icons/icon-full-color.png"
            alt="IFIP Logo"
            width={80}
            height={80}
            className="w-16 h-16 object-contain mb-4"
          />
          <h1 className="font-display text-3xl leading-tight tracking-tight text-[#101f3f] sm:text-4xl text-center">
            {isPartner ? "Set up partner access" : "Set your password"}
          </h1>
          <p className="text-sm text-on-surface-variant text-center mt-1">
            {isPartner
              ? "Create a password for your partner account."
              : "Create a password for your participant account."}
          </p>
        </div>

        {/* Loading skeleton */}
        {tokenLoading && (
          <div className="space-y-3 mb-6">
            <div className="h-4 bg-slate-100 rounded motion-safe:animate-pulse w-1/3" />
            <div className="h-12 bg-slate-100 rounded-lg motion-safe:animate-pulse" />
          </div>
        )}

        {!tokenLoading && (
          <>
            {/* Submission error */}
            {submitError && (
              <div role="alert" className="mb-5 bg-red-50 border border-red-200 text-red-700 text-sm px-4 py-3 rounded-lg">
                <p>{submitError}</p>
                {checkPassword && <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 font-semibold">
                  <Link href="/login" className="underline underline-offset-2">Sign in</Link>
                  <Link href="/forgot-password" className="underline underline-offset-2">Request a reset link</Link>
                </div>}
              </div>
            )}

            <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-5">

              {/* Email (read-only display) */}
              <div>
                <label className="block text-sm font-semibold text-primary mb-2">
                  {isPartner ? "Partner Email" : "Participant Email"}
                </label>
                <div className="relative">
                  <HiEnvelope className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-on-surface-variant/50 pointer-events-none" />
                  <input
                    type="email"
                    value={email}
                    readOnly
                    placeholder="Loading email…"
                    className="w-full min-h-[50px] pl-10 pr-4 py-3 border border-outline-variant rounded-[9px] text-base bg-slate-100/80 text-on-surface-variant cursor-default"
                  />
                </div>
              </div>

              {/* New Password */}
              <div>
                <label htmlFor="sp-password" className="block text-sm font-semibold text-primary mb-2">
                  New Password
                </label>
                <div className="relative">
                  <input
                    id="sp-password"
                    type={showPassword ? "text" : "password"}
                    placeholder="••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="new-password"
                    className="w-full min-h-[50px] pr-12 pl-4 py-3 border border-[#7185a0] rounded-[9px] text-base bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#12617e]"
                  />
                  <button type="button" onClick={() => setShowPassword(!showPassword)} className="absolute right-3.5 top-1/2 -translate-y-1/2 text-on-surface-variant/60 hover:text-primary transition-colors" aria-label="Toggle password visibility">
                    {showPassword ? <HiEyeSlash className="w-5 h-5" /> : <HiEye className="w-5 h-5" />}
                  </button>
                </div>
              </div>

              {/* Confirm Password */}
              <div>
                <label htmlFor="sp-confirm" className="block text-sm font-semibold text-primary mb-2">
                  Confirm Password
                </label>
                <div className="relative">
                  <input
                    id="sp-confirm"
                    type={showConfirm ? "text" : "password"}
                    placeholder="••••••••"
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                    autoComplete="new-password"
                    className={`w-full min-h-[50px] pr-12 pl-4 py-3 border rounded-[9px] text-base bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#12617e] ${
                      confirm.length > 0
                        ? passwordsMatch
                          ? "border-green-400 focus:border-green-500"
                          : "border-red-300 focus:border-red-400"
                        : "border-outline-variant/40 focus:border-primary focus:ring-1 focus:ring-primary/20"
                    }`}
                  />
                  <button type="button" onClick={() => setShowConfirm(!showConfirm)} className="absolute right-3.5 top-1/2 -translate-y-1/2 text-on-surface-variant/60 hover:text-primary transition-colors" aria-label="Toggle confirm visibility">
                    {showConfirm ? <HiEyeSlash className="w-5 h-5" /> : <HiEye className="w-5 h-5" />}
                  </button>
                </div>
                {confirm.length > 0 && !passwordsMatch && (
                  <p className="text-red-500 text-xs mt-1">Passwords do not match.</p>
                )}
              </div>

              {/* Security Requirements */}
              <div className="bg-primary/3 border border-primary/10 rounded-xl p-4">
                <p className="text-xs font-bold uppercase text-primary tracking-widest mb-3">Security Requirements</p>
                <ul className="flex flex-col gap-2">
                  <RequirementRow met={reqs.length} label="At least 8 characters" />
                  <RequirementRow met={reqs.uppercase} label="One uppercase letter" />
                  <RequirementRow met={reqs.number} label="One number" />
                  <RequirementRow met={reqs.special} label="One special character (!@#$…)" />
                </ul>
              </div>

              {/* Program/Partner Terms & Declaration */}
              <div className="bg-slate-50/80 border border-outline-variant/30 rounded-xl p-4 flex flex-col gap-3">
                <p className="text-xs font-bold uppercase text-primary tracking-wide">
                  {isPartner ? "Partner Declarations" : "Program Terms & Declaration"}
                </p>
                <ul className="list-disc pl-4 text-xs text-on-surface-variant flex flex-col gap-1.5 font-medium leading-relaxed">
                  {isPartner ? (
                    <>
                      <li>I confirm that the information and documents submitted in our partnership application are accurate and complete.</li>
                      <li>I confirm that I am authorised to create and manage this partner account on behalf of the organisation.</li>
                      <li>I understand that internship requests, candidate matching and placement confirmations are subject to IFIP’s review and approval.</li>
                      <li>I agree that our organisation will comply with IFIP’s partnership requirements and applicable internship policies throughout its participation in the programme.</li>
                    </>
                  ) : (
                    <>
                      <li>I confirm that the information provided is accurate and complete.</li>
                      <li>I understand that internship placement is subject to screening and matching after program completion.</li>
                      <li>I agree to participate in assessments and training.</li>
                    </>
                  )}
                </ul>
                <label className="flex items-start gap-2.5 cursor-pointer pt-2 border-t border-outline-variant/20">
                  <input
                    type="checkbox"
                    checked={termsAccepted}
                    onChange={(e) => setTermsAccepted(e.target.checked)}
                    className="w-4 h-4 text-primary rounded mt-0.5 border-outline-variant/50 focus:ring-primary/20"
                  />
                  <span className="text-xs text-primary font-bold leading-snug">
                    {isPartner ? "I have read and agree to the declarations above." : "I acknowledge, declare, and confirm all statements above."}
                  </span>
                </label>
              </div>

              {/* Submit */}
              <button
                id="set-password-submit"
                type="submit"
                disabled={loading || !allReqsMet || !passwordsMatch || !termsAccepted}
                className="w-full min-h-[50px] rounded-[9px] bg-[#101f3f] px-5 py-3 text-sm font-semibold text-white hover:bg-[#24395f] disabled:opacity-60 motion-safe:transition-colors flex items-center justify-center gap-2 mt-1"
              >
                {loading ? (
                  <>
                    <svg className="animate-spin w-4 h-4" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                    </svg>
                    Setting password…
                  </>
                ) : (
                  <>
                    Set Password &amp; Login
                    <HiArrowRightOnRectangle className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>

            <p className="text-center text-xs text-on-surface-variant/60 mt-5">
              By setting a password, you agree to our{" "}
              <a href="#" className="text-vibrant-blue hover:text-primary">Security Policy</a>.
            </p>
          </>
        )}
      </div>
    </div>
  );
}

// ── Page export (Suspense boundary required for useSearchParams) ───────
export default function SetPasswordPage() {
  return (
    <div className="min-h-screen bg-[#f8f5ef] font-sans text-on-surface flex flex-col">
      {/* Minimal top header — logo only (no full nav, this is a secure link) */}
      <header className="py-3 px-5 flex items-center justify-center border-b border-outline-variant/20 bg-white">
        <Link href="/">
          <Image
            src="/images/logos/logo-full-color.png"
            alt="IFIP Logo"
            width={130}
            height={36}
            priority
            className="h-9 w-auto object-contain"
          />
        </Link>
      </header>

      <div className="flex-1 flex flex-col items-center justify-center px-4 py-8 sm:py-12">
        <Suspense fallback={
          <div className="w-full max-w-[460px] bg-[#ffffff] rounded-[18px] border border-[#cbd8e8] p-5 sm:p-10 flex flex-col items-center gap-4">
            <div className="w-16 h-16 rounded-full bg-slate-100 motion-safe:animate-pulse" />
            <div className="h-6 w-48 bg-slate-100 rounded motion-safe:animate-pulse" />
            <div className="h-4 w-64 max-w-full bg-slate-100 rounded motion-safe:animate-pulse" />
          </div>
        }>
          <SetPasswordInner />
        </Suspense>
      </div>

      <RegistrationSupportFooter />
    </div>
  );
}
