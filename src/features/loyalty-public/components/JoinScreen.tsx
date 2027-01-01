import { useState, type FormEvent } from 'react';
import { Info, Loader2, MapPin, ShieldCheck, Sparkles } from 'lucide-react';
import { TurnstileWidget } from '@/components/turnstile';
import {
  isLoyaltyApiError,
  isOtpRequiredResponse,
  isZodFlattenDetails,
  joinLoyalty,
  verifyJoinOtp,
} from '../api';
import type { LoyaltyCopy } from '../copy';
import { describeLoyaltyError } from '../errors';
import { readableInk, withAlpha } from '../format';
import { StampIcon } from '../stamp-icon';
import type {
  JoinOtpRequiredResponse,
  JoinResponse,
  LoyaltyLocale,
  Palette,
  PublicBusiness,
  PublicProgram,
  PublicQr,
} from '../types';
import { BrandMark } from './BrandMark';

type JoinScreenProps = {
  code: string;
  program: PublicProgram;
  business: PublicBusiness;
  qr: PublicQr;
  turnstileSiteKey: string | null;
  locale: LoyaltyLocale;
  t: LoyaltyCopy;
  palette: Palette;
  showExpiredNotice: boolean;
  onJoined: (response: JoinResponse) => void;
};

type FormErrors = {
  firstName?: string;
  phone?: string;
  terms?: string;
  captcha?: string;
  form?: string;
};

type LastJoinPayload = {
  firstName: string;
  phone: string;
  whatsappConsent: boolean;
};

export function normalizePhoneInput(raw: string): string {
  return raw.replace(/[\s().-]/g, '');
}

export function isValidLoyaltyPhone(normalized: string): boolean {
  if (/^\+[1-9]\d{7,14}$/.test(normalized)) return true;
  return /^(?:00216|216|0)?[2459]\d{7}$/.test(normalized);
}

export function JoinScreen({
  code,
  program,
  business,
  qr,
  turnstileSiteKey,
  locale,
  t,
  palette,
  showExpiredNotice,
  onJoined,
}: JoinScreenProps) {
  const [firstName, setFirstName] = useState('');
  const [phone, setPhone] = useState('');
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [whatsappConsent, setWhatsappConsent] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [resetSignal, setResetSignal] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<FormErrors>({});
  const [lastJoinPayload, setLastJoinPayload] = useState<LastJoinPayload | null>(null);
  const [pendingOtp, setPendingOtp] = useState<JoinOtpRequiredResponse | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const [otpCodeError, setOtpCodeError] = useState<string | null>(null);
  const [otpError, setOtpError] = useState<string | null>(null);
  const [otpNotice, setOtpNotice] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);

  const needsCaptcha = Boolean(turnstileSiteKey);
  const locationLine = [qr.location, qr.label].filter(Boolean).join(' · ');
  const captchaBlocked = needsCaptcha && !turnstileToken;

  const clearError = (key: keyof FormErrors) => {
    setErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const resetCaptcha = () => {
    if (!needsCaptcha) return;
    setTurnstileToken(null);
    setResetSignal((value) => value + 1);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;

    const trimmedFirstName = firstName.trim().replace(/\s+/g, ' ');
    const normalizedPhone = normalizePhoneInput(phone);
    const nextErrors: FormErrors = {};

    if (!trimmedFirstName) nextErrors.firstName = t.firstNameRequired;
    else if (trimmedFirstName.length > 60) nextErrors.firstName = t.firstNameTooLong;

    if (!normalizedPhone) nextErrors.phone = t.phoneRequired;
    else if (!isValidLoyaltyPhone(normalizedPhone)) nextErrors.phone = t.phoneInvalid;

    if (!acceptTerms) nextErrors.terms = t.termsRequired;
    if (captchaBlocked) nextErrors.captcha = t.captchaRequired;

    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    setSubmitting(true);
    try {
      const payload: LastJoinPayload = {
        firstName: trimmedFirstName,
        phone: normalizedPhone,
        whatsappConsent,
      };
      const response = await joinLoyalty(code, {
        firstName: payload.firstName,
        phone: payload.phone,
        acceptTerms: true,
        whatsappConsent: payload.whatsappConsent,
        locale,
        ...(turnstileToken ? { turnstileToken } : {}),
      });
      setLastJoinPayload(payload);
      if (isOtpRequiredResponse(response)) {
        setPendingOtp(response);
        setOtpCode('');
        setOtpCodeError(null);
        setOtpError(null);
        setOtpNotice(null);
        setErrors({});
        resetCaptcha();
      } else {
        onJoined(response);
      }
    } catch (error) {
      if (isLoyaltyApiError(error) && error.status === 400) {
        const fieldErrors = isZodFlattenDetails(error.details) ? error.details.fieldErrors : undefined;
        const mapped: FormErrors = {};
        if (fieldErrors?.firstName?.length) {
          mapped.firstName =
            trimmedFirstName.length > 60 ? t.firstNameTooLong : t.firstNameRequired;
        }
        if (fieldErrors?.phone?.length) mapped.phone = t.phoneInvalid;
        if (fieldErrors?.acceptTerms?.length) mapped.terms = t.termsRequired;
        if (fieldErrors?.turnstileToken?.length) mapped.captcha = t.captchaRequired;
        if (Object.keys(mapped).length > 0) {
          setErrors(mapped);
        } else {
          setErrors({ form: describeLoyaltyError(error, t, t.validationError) });
        }
      } else if (isLoyaltyApiError(error) && error.status === 409) {
        setErrors({ form: t.phoneUnavailable });
      } else {
        setErrors({ form: describeLoyaltyError(error, t, t.genericError) });
      }
      resetCaptcha();
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifySubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!pendingOtp || verifying) return;
    const normalizedCode = otpCode.replace(/\D/g, '');
    if (!/^\d{6}$/.test(normalizedCode)) {
      setOtpCodeError(t.otpCodeInvalid);
      setOtpError(null);
      return;
    }
    setOtpCodeError(null);
    setOtpError(null);
    setOtpNotice(null);
    setVerifying(true);
    try {
      const response = await verifyJoinOtp(code, {
        challengeId: pendingOtp.challengeId,
        code: normalizedCode,
      });
      if (isOtpRequiredResponse(response)) {
        setPendingOtp(response);
        setOtpCode('');
        setOtpNotice(t.otpResendSent);
        return;
      }
      onJoined(response);
    } catch (error) {
      if (isLoyaltyApiError(error) && error.status === 409) {
        setOtpError(t.phoneUnavailable);
      } else {
        setOtpError(describeLoyaltyError(error, t, t.otpInvalid));
      }
    } finally {
      setVerifying(false);
    }
  };

  const handleResend = async () => {
    if (!lastJoinPayload || submitting || verifying) return;
    if (captchaBlocked) {
      setOtpError(t.captchaRequired);
      return;
    }
    setSubmitting(true);
    setOtpError(null);
    setOtpCodeError(null);
    setOtpNotice(null);
    try {
      const response = await joinLoyalty(code, {
        firstName: lastJoinPayload.firstName,
        phone: lastJoinPayload.phone,
        acceptTerms: true,
        whatsappConsent: lastJoinPayload.whatsappConsent,
        locale,
        ...(turnstileToken ? { turnstileToken } : {}),
      });
      if (isOtpRequiredResponse(response)) {
        setPendingOtp(response);
        setOtpCode('');
        setOtpNotice(t.otpResendSent);
      } else {
        onJoined(response);
      }
    } catch (error) {
      if (isLoyaltyApiError(error) && error.status === 409) {
        setOtpError(t.phoneUnavailable);
      } else {
        setOtpError(describeLoyaltyError(error, t, t.genericError));
      }
    } finally {
      setSubmitting(false);
      resetCaptcha();
    }
  };

  const handleBack = () => {
    if (verifying || submitting) return;
    setPendingOtp(null);
    setOtpCode('');
    setOtpCodeError(null);
    setOtpError(null);
    setOtpNotice(null);
    setErrors({});
    resetCaptcha();
  };

  return (
    <section className="mx-auto w-full max-w-md">
      {showExpiredNotice && (
        <div
          role="status"
          className="mb-4 flex items-start gap-2 rounded-2xl border p-3 text-sm leading-relaxed"
          style={{
            backgroundColor: withAlpha(palette.primary, 0.06),
            borderColor: withAlpha(palette.primary, 0.18),
            color: palette.textColor,
          }}
        >
          <Info className="mt-0.5 h-4 w-4 shrink-0" style={{ color: palette.primary }} aria-hidden="true" />
          <span>{t.sessionExpiredNotice}</span>
        </div>
      )}

      <div className="flex flex-col items-center text-center">
        <BrandMark name={business.name} logo={business.logo} primary={palette.primary} size="lg" />
        <p
          className="mt-4 text-xs font-semibold uppercase tracking-[0.18em]"
          style={{ color: palette.mutedColor }}
        >
          {business.name}
        </p>
        <h1
          className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl"
          style={{ color: palette.textColor }}
        >
          {t.joinHeading(program.name)}
        </h1>
        {program.description && (
          <p className="mt-2 text-sm leading-relaxed" style={{ color: palette.mutedColor }}>
            {program.description}
          </p>
        )}
        {locationLine && (
          <p
            className="mt-2 inline-flex items-center gap-1.5 text-xs"
            style={{ color: palette.mutedColor }}
          >
            <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{locationLine}</span>
          </p>
        )}
      </div>

      <div
        className="mt-5 flex items-center gap-3 rounded-2xl border bg-white/90 p-4 text-start shadow-sm backdrop-blur-sm"
        style={{ borderColor: withAlpha(palette.textColor, 0.08) }}
      >
        <div
          className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl"
          style={{ backgroundColor: withAlpha(palette.accent, 0.18), color: palette.primary }}
        >
          <StampIcon icon={program.stampIcon} className="h-6 w-6" />
        </div>
        <div className="min-w-0">
          <p className="text-sm font-semibold" style={{ color: palette.textColor }}>
            {t.rewardSummary(program.targetStamps, program.rewardTitle)}
          </p>
          {program.rewardDescription && (
            <p className="mt-0.5 text-xs leading-relaxed" style={{ color: palette.mutedColor }}>
              {program.rewardDescription}
            </p>
          )}
          {program.welcomeStamp && (
            <span
              className="mt-1.5 inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold"
              style={{
                backgroundColor: withAlpha(palette.accent, 0.2),
                color: palette.textColor,
              }}
            >
              {t.welcomeStampBadge}
            </span>
          )}
        </div>
      </div>

      {pendingOtp ? (
        <form
          noValidate
          onSubmit={(event) => void handleVerifySubmit(event)}
          className="mt-4 rounded-3xl border bg-white p-5 shadow-lg sm:p-6"
          style={{ borderColor: withAlpha(palette.textColor, 0.08) }}
        >
          <div className="flex flex-col gap-4">
            <div className="text-start">
              <div
                className="flex h-11 w-11 items-center justify-center rounded-2xl"
                style={{ backgroundColor: withAlpha(palette.primary, 0.12), color: palette.primary }}
              >
                <ShieldCheck className="h-5 w-5" aria-hidden="true" />
              </div>
              <h2
                className="mt-3 text-lg font-bold tracking-tight"
                style={{ color: palette.textColor }}
              >
                {t.otpTitle}
              </h2>
              <p className="mt-1 text-sm leading-relaxed" style={{ color: palette.mutedColor }}>
                {t.otpSentTo(pendingOtp.phoneMasked)}
              </p>
              <p className="mt-1 text-xs leading-relaxed" style={{ color: palette.mutedColor }}>
                {pendingOtp.purpose === 'consent' ? t.otpPurposeConsent : t.otpPurposeClaim}
              </p>
            </div>

            <div>
              <label
                htmlFor="loyalty-otp-code"
                className="mb-1.5 block text-sm font-semibold"
                style={{ color: palette.textColor }}
              >
                {t.otpCodeLabel}
              </label>
              <input
                id="loyalty-otp-code"
                name="code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                dir="ltr"
                maxLength={6}
                value={otpCode}
                onChange={(event) => {
                  setOtpCode(event.target.value.replace(/\D/g, '').slice(0, 6));
                  setOtpCodeError(null);
                  setOtpError(null);
                }}
                placeholder={t.otpCodePlaceholder}
                aria-invalid={Boolean(otpCodeError)}
                aria-describedby={otpCodeError ? 'loyalty-otp-code-error' : undefined}
                className="w-full rounded-xl border bg-white px-3.5 py-3 text-center text-xl font-semibold tracking-[0.3em] text-slate-900 placeholder:text-slate-400"
                style={{
                  borderColor: otpCodeError ? '#DC2626' : withAlpha(palette.textColor, 0.16),
                }}
              />
              {otpCodeError && (
                <p id="loyalty-otp-code-error" role="alert" className="mt-1.5 text-xs font-medium text-red-600">
                  {otpCodeError}
                </p>
              )}
            </div>

            {otpNotice && (
              <div
                role="status"
                className="rounded-xl border p-3 text-sm leading-relaxed"
                style={{
                  backgroundColor: withAlpha(palette.primary, 0.06),
                  borderColor: withAlpha(palette.primary, 0.18),
                  color: palette.textColor,
                }}
              >
                {otpNotice}
              </div>
            )}

            {otpError && (
              <div
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"
              >
                {otpError}
              </div>
            )}

            {turnstileSiteKey && (
              <div>
                <TurnstileWidget
                  siteKey={turnstileSiteKey}
                  action="loyalty_join"
                  onToken={setTurnstileToken}
                  resetSignal={resetSignal}
                />
                {captchaBlocked && (
                  <p className="mt-1.5 text-xs" style={{ color: palette.mutedColor }}>
                    {t.captchaHint}
                  </p>
                )}
              </div>
            )}

            <button
              type="submit"
              disabled={verifying}
              className="mt-1 flex w-full items-center justify-center gap-2 rounded-2xl px-4 py-3.5 text-base font-semibold shadow-sm transition hover:brightness-95 active:brightness-90 disabled:cursor-not-allowed disabled:opacity-60"
              style={{ backgroundColor: palette.primary, color: readableInk(palette.primary) }}
            >
              {verifying ? (
                <Loader2 className="h-5 w-5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
              ) : (
                <ShieldCheck className="h-5 w-5" aria-hidden="true" />
              )}
              {verifying ? t.otpVerifying : t.otpVerify}
            </button>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => void handleResend()}
                disabled={submitting || verifying || captchaBlocked}
                className="text-xs font-semibold underline decoration-1 underline-offset-2 transition hover:opacity-80 disabled:cursor-not-allowed disabled:opacity-50"
                style={{ color: palette.primary }}
              >
                {submitting ? t.otpResending : t.otpResend}
              </button>
              <button
                type="button"
                onClick={handleBack}
                disabled={submitting || verifying}
                className="text-xs font-medium underline decoration-1 underline-offset-2 transition hover:opacity-80 disabled:cursor-not-allowed disabled:opacity-50"
                style={{ color: palette.mutedColor }}
              >
                {t.otpBack}
              </button>
            </div>
          </div>
        </form>
      ) : (
        <form
          noValidate
          onSubmit={(event) => void handleSubmit(event)}
          className="mt-4 rounded-3xl border bg-white p-5 shadow-lg sm:p-6"
          style={{ borderColor: withAlpha(palette.textColor, 0.08) }}
        >
          <div className="flex flex-col gap-4">
            <div>
              <label
                htmlFor="loyalty-first-name"
                className="mb-1.5 block text-sm font-semibold"
                style={{ color: palette.textColor }}
              >
                {t.firstNameLabel}
              </label>
              <input
                id="loyalty-first-name"
                name="firstName"
                type="text"
                autoComplete="given-name"
                value={firstName}
                onChange={(event) => {
                  setFirstName(event.target.value);
                  clearError('firstName');
                }}
                placeholder={t.firstNamePlaceholder}
                aria-invalid={Boolean(errors.firstName)}
                aria-describedby={errors.firstName ? 'loyalty-first-name-error' : undefined}
                className="w-full rounded-xl border bg-white px-3.5 py-3 text-base text-slate-900 placeholder:text-slate-400"
                style={{
                  borderColor: errors.firstName
                    ? '#DC2626'
                    : withAlpha(palette.textColor, 0.16),
                }}
              />
              {errors.firstName && (
                <p id="loyalty-first-name-error" role="alert" className="mt-1.5 text-xs font-medium text-red-600">
                  {errors.firstName}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="loyalty-phone"
                className="mb-1.5 block text-sm font-semibold"
                style={{ color: palette.textColor }}
              >
                {t.phoneLabel}
              </label>
              <input
                id="loyalty-phone"
                name="phone"
                type="tel"
                inputMode="tel"
                dir="ltr"
                autoComplete="tel"
                value={phone}
                onChange={(event) => {
                  setPhone(event.target.value);
                  clearError('phone');
                }}
                placeholder={t.phonePlaceholder}
                aria-invalid={Boolean(errors.phone)}
                aria-describedby={errors.phone ? 'loyalty-phone-error' : undefined}
                className="w-full rounded-xl border bg-white px-3.5 py-3 text-start text-base text-slate-900 placeholder:text-slate-400"
                style={{
                  borderColor: errors.phone ? '#DC2626' : withAlpha(palette.textColor, 0.16),
                }}
              />
              {errors.phone && (
                <p id="loyalty-phone-error" role="alert" className="mt-1.5 text-xs font-medium text-red-600">
                  {errors.phone}
                </p>
              )}
              <p className="mt-1.5 text-xs leading-relaxed" style={{ color: palette.mutedColor }}>
                {t.returningHint}
              </p>
            </div>

            <div>
              <label htmlFor="loyalty-terms" className="flex cursor-pointer items-start gap-2.5">
                <input
                  id="loyalty-terms"
                  name="acceptTerms"
                  type="checkbox"
                  checked={acceptTerms}
                  onChange={(event) => {
                    setAcceptTerms(event.target.checked);
                    clearError('terms');
                  }}
                  aria-invalid={Boolean(errors.terms)}
                  aria-describedby={errors.terms ? 'loyalty-terms-error' : undefined}
                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300"
                  style={{ accentColor: palette.primary }}
                />
                <span className="text-xs leading-5" style={{ color: palette.textColor }}>
                  {t.termsConsent}
                </span>
              </label>
              {errors.terms && (
                <p id="loyalty-terms-error" role="alert" className="mt-1.5 text-xs font-medium text-red-600">
                  {errors.terms}
                </p>
              )}
            </div>

            <label htmlFor="loyalty-whatsapp" className="flex cursor-pointer items-start gap-2.5">
              <input
                id="loyalty-whatsapp"
                name="whatsappConsent"
                type="checkbox"
                checked={whatsappConsent}
                onChange={(event) => setWhatsappConsent(event.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300"
                style={{ accentColor: palette.primary }}
              />
              <span className="text-xs leading-5" style={{ color: palette.mutedColor }}>
                {t.whatsappConsent}
              </span>
            </label>

            <p className="text-xs leading-relaxed" style={{ color: palette.mutedColor }}>
              {t.noAccountNote}
            </p>

            {turnstileSiteKey && (
              <div>
                <TurnstileWidget
                  siteKey={turnstileSiteKey}
                  action="loyalty_join"
                  onToken={setTurnstileToken}
                  resetSignal={resetSignal}
                />
                {captchaBlocked && (
                  <p className="mt-1.5 text-xs" style={{ color: palette.mutedColor }}>
                    {t.captchaHint}
                  </p>
                )}
                {errors.captcha && (
                  <p role="alert" className="mt-1.5 text-xs font-medium text-red-600">
                    {errors.captcha}
                  </p>
                )}
              </div>
            )}

            {errors.form && (
              <div
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"
              >
                {errors.form}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || captchaBlocked}
              className="mt-1 flex w-full items-center justify-center gap-2 rounded-2xl px-4 py-3.5 text-base font-semibold shadow-sm transition hover:brightness-95 active:brightness-90 disabled:cursor-not-allowed disabled:opacity-60"
              style={{ backgroundColor: palette.primary, color: readableInk(palette.primary) }}
            >
              {submitting ? (
                <Loader2 className="h-5 w-5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
              ) : (
                <Sparkles className="h-5 w-5" aria-hidden="true" />
              )}
              {submitting ? t.joining : t.joinSubmit}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
