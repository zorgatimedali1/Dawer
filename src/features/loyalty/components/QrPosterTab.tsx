import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import {
  AlertTriangle,
  Copy,
  MapPin,
  Pencil,
  Plus,
  Power,
  PowerOff,
  QrCode,
  RefreshCw,
  ScanLine,
  Trash2,
  Users,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { SkeletonCard } from '@/components/ui/skeleton';
import type { ToastItem } from '@/components/ui/toast';
import { cn } from '@/lib/cn';
import { withChunkRecovery } from '@/lib/lazy-recovery';
import { loyaltyApi } from '../api';
import { interpolate, type LoyaltyCopy } from '../copy';
import { errorText, publicCardUrl } from '../format';
import type {
  DesignData,
  LoyaltyBusiness,
  LoyaltyProgram,
  QrCodeItem,
} from '../types';
import { ConfirmModal } from './ConfirmModal';

// qrcode + poster rendering is the heaviest part of this page and only needed
// for the live preview; load it after the QR list paints.
const PosterStudio = lazy(withChunkRecovery(() => import('./PosterStudio')));

export interface QrPosterTabProps {
  program: LoyaltyProgram;
  business: LoyaltyBusiness;
  canManage: boolean;
  design: DesignData;
  copy: LoyaltyCopy;
  toast: (item: Omit<ToastItem, 'id'>) => void;
  refreshToken: number;
}

async function copyTextToClipboard(text: string): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  try {
    const copied = document.execCommand('copy');
    if (!copied) throw new Error('Copy command failed.');
  } finally {
    textarea.remove();
  }
}

const QR_PAGE_SIZE = 20;
const DEFAULT_VENUE_RADIUS = '150';
const EMPTY_VENUE: VenueDraft = { latitude: null, longitude: null, radiusM: DEFAULT_VENUE_RADIUS };

type VenueDraft = {
  latitude: number | null;
  longitude: number | null;
  radiusM: string;
};

function roundCoordinate(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function parseRadius(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number.parseInt(trimmed, 10);
  return value >= 30 && value <= 5000 ? value : null;
}

function venueFromQr(item: QrCodeItem | null): VenueDraft {
  const latitude = typeof item?.latitude === 'number' ? item.latitude : null;
  const longitude = typeof item?.longitude === 'number' ? item.longitude : null;
  const hasVenue = latitude !== null && longitude !== null;
  return {
    latitude: hasVenue ? latitude : null,
    longitude: hasVenue ? longitude : null,
    radiusM:
      item && typeof item.radiusM === 'number' && Number.isFinite(item.radiusM)
        ? String(item.radiusM)
        : DEFAULT_VENUE_RADIUS,
  };
}

/**
 * Optional venue geofence controls: captures the business GPS position via the
 * browser so the public card only accepts stamps inside the chosen radius.
 */
function VenueLocationFields({
  idPrefix,
  value,
  onChange,
  disabled,
  copy,
}: {
  idPrefix: string;
  value: VenueDraft;
  onChange: (next: VenueDraft) => void;
  disabled?: boolean;
  copy: LoyaltyCopy;
}) {
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latitude = value.latitude;
  const longitude = value.longitude;
  const hasVenue = latitude !== null && longitude !== null;

  const locate = () => {
    if (locating || disabled) return;
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setError(copy.qr.venueGeolocationUnavailable);
      return;
    }
    setLocating(true);
    setError(null);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setLocating(false);
        onChange({
          ...value,
          latitude: roundCoordinate(position.coords.latitude),
          longitude: roundCoordinate(position.coords.longitude),
        });
      },
      () => {
        setLocating(false);
        setError(copy.qr.venueGeolocationUnavailable);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 },
    );
  };

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-line bg-surface-2/40 p-3.5">
      <div className="flex flex-col gap-1">
        <span className="text-[13px] font-medium text-ink">{copy.qr.venueTitle}</span>
        <p className="text-[12.5px] leading-relaxed text-ink-muted">{copy.qr.venueHint}</p>
      </div>
      {hasVenue ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-ink">
              <MapPin className="h-3.5 w-3.5 shrink-0 text-brand-600 dark:text-brand-300" aria-hidden />
              {interpolate(copy.qr.venueCaptured, {
                lat: latitude.toFixed(5),
                lng: longitude.toFixed(5),
              })}
            </p>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={disabled}
              onClick={() => {
                setError(null);
                onChange({ ...value, latitude: null, longitude: null });
              }}
            >
              {copy.qr.venueRemove}
            </Button>
          </div>
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor={`${idPrefix}-venue-radius`}
              className="text-[12.5px] font-medium text-ink"
            >
              {copy.qr.venueRadiusLabel}
            </label>
            <Input
              id={`${idPrefix}-venue-radius`}
              type="number"
              inputMode="numeric"
              min={30}
              max={5000}
              step={10}
              value={value.radiusM}
              disabled={disabled}
              onChange={(event) => {
                setError(null);
                onChange({ ...value, radiusM: event.target.value });
              }}
              className="max-w-[9rem]"
            />
            <p className="text-[11.5px] text-ink-subtle">{copy.qr.venueRadiusHint}</p>
          </div>
        </div>
      ) : (
        <div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            loading={locating}
            disabled={disabled || locating}
            onClick={locate}
          >
            {!locating ? <MapPin className="h-3.5 w-3.5" aria-hidden /> : null}
            {locating ? copy.qr.venueLocating : copy.qr.venueUseCurrent}
          </Button>
        </div>
      )}
      {error ? (
        <p role="alert" className="text-[12.5px] leading-snug text-danger-700 dark:text-danger-300">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function qrName(qr: QrCodeItem, copy: LoyaltyCopy): string {
  return qr.label?.trim() || interpolate(copy.qr.defaultQrName, { code: qr.publicCode });
}

export function QrPosterTab({
  program,
  business,
  canManage,
  design,
  copy,
  toast,
  refreshToken,
}: QrPosterTabProps) {
  const baseId = useId();
  const [qrCodes, setQrCodes] = useState<QrCodeItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [page, setPage] = useState(1);

  const [newLabel, setNewLabel] = useState('');
  const [newLocation, setNewLocation] = useState('');
  const [newVenue, setNewVenue] = useState<VenueDraft>(EMPTY_VENUE);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [editing, setEditing] = useState<QrCodeItem | null>(null);
  const [editLabel, setEditLabel] = useState('');
  const [editLocation, setEditLocation] = useState('');
  const [editVenue, setEditVenue] = useState<VenueDraft>(EMPTY_VENUE);
  const [editActive, setEditActive] = useState(true);
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const [deactivateTarget, setDeactivateTarget] = useState<QrCodeItem | null>(null);
  const [deactivateBusy, setDeactivateBusy] = useState(false);
  const [deactivateError, setDeactivateError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<QrCodeItem | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [reactivatingId, setReactivatingId] = useState<string | null>(null);

  const seq = useRef(0);

  const loadQr = useCallback(async () => {
    const current = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      const items = await loyaltyApi.listQr();
      if (current !== seq.current) return;
      setQrCodes(items);
    } catch (cause) {
      if (current !== seq.current) return;
      setError(errorText(cause, copy.qr.errorTitle));
    } finally {
      if (current === seq.current) setLoading(false);
    }
  }, [copy.qr.errorTitle]);

  useEffect(() => {
    void loadQr();
  }, [loadQr, refreshToken]);

  const selectedQr =
    qrCodes.find((item) => item.id === selectedId) ??
    qrCodes.find((item) => item.active) ??
    qrCodes[0] ??
    null;

  const qrPageCount = Math.max(1, Math.ceil(qrCodes.length / QR_PAGE_SIZE));
  const currentQrPage = Math.min(page, qrPageCount);
  const visibleQrCodes = qrCodes.slice(
    (currentQrPage - 1) * QR_PAGE_SIZE,
    currentQrPage * QR_PAGE_SIZE,
  );

  const handleCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canManage || creating) return;
    const hasVenue = newVenue.latitude !== null && newVenue.longitude !== null;
    const radiusM = parseRadius(newVenue.radiusM);
    if (hasVenue && radiusM === null) {
      setCreateError(copy.qr.venueRadiusInvalid);
      return;
    }
    setCreating(true);
    setCreateError(null);
    try {
      const created = await loyaltyApi.createQr({
        label: newLabel.trim() || null,
        location: newLocation.trim() || null,
        ...(hasVenue
          ? { latitude: newVenue.latitude, longitude: newVenue.longitude, radiusM: radiusM ?? 150 }
          : {}),
      });
      setQrCodes((prev) => [created, ...prev.filter((item) => item.id !== created.id)]);
      setSelectedId(created.id);
      setNewLabel('');
      setNewLocation('');
      setNewVenue({ ...EMPTY_VENUE });
      toast({
        title: copy.qr.createSuccess,
        description: copy.qr.createSuccessDescription,
        tone: 'success',
      });
    } catch (cause) {
      const message = errorText(cause, copy.qr.createError);
      setCreateError(message);
      toast({ title: copy.qr.createError, description: message, tone: 'danger' });
    } finally {
      setCreating(false);
    }
  };

  const openEdit = (item: QrCodeItem) => {
    if (!canManage) return;
    setEditing(item);
    setEditLabel(item.label ?? '');
    setEditLocation(item.location ?? '');
    setEditVenue(venueFromQr(item));
    setEditActive(item.active);
    setEditError(null);
  };

  const closeEdit = () => {
    if (editSaving) return;
    setEditing(null);
    setEditError(null);
  };

  const handleEditSave = async () => {
    if (!editing || !canManage || editSaving) return;
    const hasVenue = editVenue.latitude !== null && editVenue.longitude !== null;
    const radiusM = parseRadius(editVenue.radiusM);
    if (hasVenue && radiusM === null) {
      setEditError(copy.qr.venueRadiusInvalid);
      return;
    }
    const hadVenue =
      typeof editing.latitude === 'number' || typeof editing.longitude === 'number';
    const venuePatch = hasVenue
      ? { latitude: editVenue.latitude, longitude: editVenue.longitude, radiusM: radiusM ?? 150 }
      : hadVenue
        ? { latitude: null, longitude: null }
        : {};
    setEditSaving(true);
    setEditError(null);
    try {
      const updated = await loyaltyApi.updateQr(editing.id, {
        label: editLabel.trim() || null,
        location: editLocation.trim() || null,
        active: editActive,
        ...venuePatch,
      });
      setQrCodes((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      setEditing(null);
      toast({ title: copy.qr.editSuccess, tone: 'success' });
    } catch (cause) {
      const message = errorText(cause, copy.qr.editError);
      setEditError(message);
      toast({ title: copy.qr.editError, description: message, tone: 'danger' });
    } finally {
      setEditSaving(false);
    }
  };

  const handleDeactivate = async () => {
    if (!deactivateTarget || deactivateBusy) return;
    setDeactivateBusy(true);
    setDeactivateError(null);
    try {
      const updated = await loyaltyApi.deactivateQr(deactivateTarget.id);
      setQrCodes((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      setDeactivateTarget(null);
      toast({ title: copy.qr.deactivateSuccess, tone: 'success' });
    } catch (cause) {
      const message = errorText(cause, copy.qr.deactivateError);
      setDeactivateError(message);
      toast({ title: copy.qr.deactivateError, description: message, tone: 'danger' });
    } finally {
      setDeactivateBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget || deleteBusy) return;
    const targetId = deleteTarget.id;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await loyaltyApi.removeQr(targetId);
      setQrCodes((prev) => prev.filter((item) => item.id !== targetId));
      setSelectedId((current) => (current === targetId ? null : current));
      setDeleteTarget(null);
      toast({ title: copy.qr.deleteSuccess, tone: 'success' });
    } catch (cause) {
      const message = errorText(cause, copy.qr.deleteError);
      setDeleteError(message);
      toast({ title: copy.qr.deleteError, description: message, tone: 'danger' });
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleReactivate = async (item: QrCodeItem) => {
    if (!canManage || reactivatingId) return;
    setReactivatingId(item.id);
    try {
      const updated = await loyaltyApi.updateQr(item.id, { active: true });
      setQrCodes((prev) => prev.map((entry) => (entry.id === updated.id ? updated : entry)));
      toast({ title: copy.qr.reactivateSuccess, tone: 'success' });
    } catch (cause) {
      toast({
        title: copy.qr.reactivateError,
        description: errorText(cause, copy.qr.reactivateError),
        tone: 'danger',
      });
    } finally {
      setReactivatingId(null);
    }
  };

  const handleCopy = async (item: QrCodeItem) => {
    const url = publicCardUrl(item.publicCode);
    try {
      await copyTextToClipboard(url);
      toast({
        title: copy.common.copiedTitle,
        description: copy.qr.copiedDescription,
        tone: 'success',
      });
    } catch {
      toast({
        title: copy.common.copyErrorTitle,
        description: copy.qr.copyErrorDescription,
        tone: 'danger',
      });
    }
  };

  const handleRefreshList = () => {
    void loadQr();
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-ink">
              {copy.qr.title}
            </h2>
            <p className="mt-1 max-w-3xl text-[13px] leading-relaxed text-ink-muted">
              {copy.qr.description}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleRefreshList}
            loading={loading && qrCodes.length > 0}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            {copy.common.refresh}
          </Button>
        </div>

        {!canManage ? (
          <div className="rounded-lg border border-line bg-surface-2/70 px-3.5 py-3 text-[13px] leading-relaxed text-ink-muted">
            {copy.qr.readOnlyNotice}
          </div>
        ) : null}
      </div>

      {canManage ? (
        <Card className="p-5 sm:p-6">
          <div className="flex flex-col gap-1">
            <h3 className="text-[14px] font-semibold text-ink">{copy.qr.createTitle}</h3>
            <p className="text-[13px] leading-relaxed text-ink-muted">{copy.qr.createDescription}</p>
          </div>
          <form className="mt-4 flex flex-col gap-4" onSubmit={(event) => void handleCreate(event)}>
            {createError ? (
              <p
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-danger-600/30 bg-danger-50 px-3 py-2.5 text-[13px] leading-snug text-danger-800 dark:bg-danger-900/25 dark:text-danger-200"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                <span className="min-w-0 break-words">{createError}</span>
              </p>
            ) : null}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label={copy.qr.labelLabel} htmlFor={`${baseId}-new-label`}>
                <Input
                  id={`${baseId}-new-label`}
                  value={newLabel}
                  onChange={(event) => setNewLabel(event.target.value)}
                  placeholder={copy.qr.labelPlaceholder}
                  maxLength={80}
                  disabled={creating}
                />
              </Field>
              <Field label={copy.qr.locationLabel} htmlFor={`${baseId}-new-location`}>
                <Input
                  id={`${baseId}-new-location`}
                  value={newLocation}
                  onChange={(event) => setNewLocation(event.target.value)}
                  placeholder={copy.qr.locationPlaceholder}
                  maxLength={120}
                  disabled={creating}
                />
              </Field>
            </div>
            <VenueLocationFields
              idPrefix={`${baseId}-new`}
              value={newVenue}
              onChange={setNewVenue}
              disabled={creating}
              copy={copy}
            />
            <div>
              <Button type="submit" variant="primary" size="sm" loading={creating} disabled={creating}>
                <Plus className="h-4 w-4" aria-hidden />
                {creating ? copy.qr.creating : copy.qr.create}
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      <section className="flex flex-col gap-3" aria-label={copy.qr.listTitle}>
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-[14px] font-semibold text-ink">{copy.qr.listTitle}</h3>
          <span className="text-[12.5px] text-ink-subtle">
            {interpolate(copy.qr.listCount, { count: qrCodes.length })}
          </span>
        </div>

        {error ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning-600/30 bg-warning-50 px-3.5 py-3 text-[13px] text-warning-800 dark:bg-warning-900/25 dark:text-warning-200"
          >
            <span className="flex min-w-0 items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
              <span className="min-w-0 break-words">{error}</span>
            </span>
            <Button type="button" variant="outline" size="xs" onClick={handleRefreshList}>
              <RefreshCw className="h-3.5 w-3.5" aria-hidden />
              {copy.common.retry}
            </Button>
          </div>
        ) : null}

        {loading && qrCodes.length === 0 ? (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2" aria-busy="true">
            <SkeletonCard />
            <SkeletonCard />
          </div>
        ) : qrCodes.length === 0 && !error ? (
          <Card>
            <EmptyState
              icon={QrCode}
              title={copy.qr.emptyTitle}
              description={copy.qr.emptyDescription}
              size="sm"
            />
          </Card>
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {visibleQrCodes.map((item) => {
              const name = qrName(item, copy);
              const url = publicCardUrl(item.publicCode);
              const selected = selectedQr?.id === item.id;
              return (
                <Card
                  key={item.id}
                  className={cn(
                    'flex min-w-0 flex-col gap-3 p-4 sm:p-5',
                    selected && 'border-accent/70 shadow-glow-sm',
                  )}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="truncate text-[14px] font-semibold text-ink">{name}</h4>
                        {selected ? (
                          <Badge size="sm" tone="brand">
                            {copy.qr.selectedForPoster}
                          </Badge>
                        ) : null}
                      </div>
                      {item.location ? (
                        <p className="mt-1 flex items-center gap-1 text-[12.5px] text-ink-muted">
                          <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden />
                          <span className="min-w-0 break-words">{item.location}</span>
                        </p>
                      ) : null}
                    </div>
                    <Badge size="sm" tone={item.active ? 'success' : 'neutral'} dot>
                      {item.active ? copy.qr.active : copy.qr.inactive}
                    </Badge>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[12.5px] text-ink-muted">
                    <span className="inline-flex items-center gap-1">
                      <ScanLine className="h-3.5 w-3.5" aria-hidden />
                      {interpolate(copy.qr.statsScans, { count: item.scanCount })}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Users className="h-3.5 w-3.5" aria-hidden />
                      {interpolate(copy.qr.statsJoins, { count: item.joinCount })}
                    </span>
                    {typeof item.latitude === 'number' && typeof item.longitude === 'number' ? (
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="h-3.5 w-3.5" aria-hidden />
                        {interpolate(copy.qr.venueActiveBadge, {
                          radius: item.radiusM ?? 150,
                        })}
                      </span>
                    ) : null}
                    <span className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[11.5px] text-ink-subtle">
                      {copy.qr.publicCode}: {item.publicCode}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 rounded-lg border border-line bg-surface-2/50 px-3 py-2">
                    <span className="min-w-0 flex-1 break-all font-mono text-[11.5px] text-ink-muted">
                      {url}
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => void handleCopy(item)}
                      aria-label={interpolate(copy.qr.copyAria, { code: item.publicCode })}
                      title={copy.qr.copyLink}
                    >
                      <Copy className="h-4 w-4" aria-hidden />
                    </Button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
                    <Button
                      type="button"
                      variant={selected ? 'subtle' : 'outline'}
                      size="xs"
                      onClick={() => setSelectedId(item.id)}
                      aria-pressed={selected}
                      aria-label={interpolate(copy.qr.viewAria, { name })}
                    >
                      <QrCode className="h-3.5 w-3.5" aria-hidden />
                      {copy.qr.showPoster}
                    </Button>
                    {canManage ? (
                      <>
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          onClick={() => openEdit(item)}
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden />
                          {copy.qr.edit}
                        </Button>
                        {item.active ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            onClick={() => {
                              setDeactivateTarget(item);
                              setDeactivateError(null);
                            }}
                          >
                            <PowerOff className="h-3.5 w-3.5" aria-hidden />
                            {copy.qr.deactivate}
                          </Button>
                        ) : (
                          <>
                            <Button
                              type="button"
                              variant="ghost"
                              size="xs"
                              loading={reactivatingId === item.id}
                              onClick={() => void handleReactivate(item)}
                            >
                              <Power className="h-3.5 w-3.5" aria-hidden />
                              {copy.qr.reactivate}
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="xs"
                              className="text-danger-700 hover:bg-danger-50 hover:text-danger-800 dark:text-danger-300 dark:hover:bg-danger-900/30 dark:hover:text-danger-200"
                              onClick={() => {
                                setDeleteTarget(item);
                                setDeleteError(null);
                              }}
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden />
                              {copy.qr.deleteQr}
                            </Button>
                          </>
                        )}
                      </>
                    ) : null}
                  </div>
                </Card>
              );
            })}
          </div>
        )}
        {qrPageCount > 1 ? (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-3 py-2.5">
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={currentQrPage <= 1}
              onClick={() => setPage((value) => Math.max(1, value - 1))}
            >
              {copy.common.previous}
            </Button>
            <span className="text-[12px] text-ink-subtle">
              {interpolate(copy.common.pageOf, {
                page: currentQrPage,
                pages: qrPageCount,
              })}
            </span>
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={currentQrPage >= qrPageCount}
              onClick={() => setPage((value) => Math.min(qrPageCount, value + 1))}
            >
              {copy.common.next}
            </Button>
          </div>
        ) : null}
      </section>

      <Suspense
        fallback={
          <Card className="p-5" aria-busy="true">
            <span className="text-[12.5px] text-ink-subtle">{copy.poster.qrLoading}</span>
          </Card>
        }
      >
        <PosterStudio
          program={program}
          business={business}
          qr={selectedQr}
          templates={design.posterTemplates}
          themes={design.themes}
          copy={copy}
          toast={toast}
        />
      </Suspense>

      <Modal
        open={editing !== null}
        onClose={closeEdit}
        title={copy.qr.editTitle}
        size="sm"
        closeOnBackdrop={!editSaving}
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={closeEdit} disabled={editSaving}>
              {copy.common.cancel}
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => void handleEditSave()}
              loading={editSaving}
              disabled={editSaving || !editing}
            >
              {editSaving ? copy.qr.editSaving : copy.qr.editSave}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          {editError ? (
            <p
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-danger-600/30 bg-danger-50 px-3 py-2.5 text-[13px] leading-snug text-danger-800 dark:bg-danger-900/25 dark:text-danger-200"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span className="min-w-0 break-words">{editError}</span>
            </p>
          ) : null}
          <Field label={copy.qr.labelLabel} htmlFor={`${baseId}-edit-label`}>
            <Input
              id={`${baseId}-edit-label`}
              value={editLabel}
              onChange={(event) => setEditLabel(event.target.value)}
              placeholder={copy.qr.labelPlaceholder}
              maxLength={80}
              disabled={editSaving}
            />
          </Field>
          <Field label={copy.qr.locationLabel} htmlFor={`${baseId}-edit-location`}>
            <Input
              id={`${baseId}-edit-location`}
              value={editLocation}
              onChange={(event) => setEditLocation(event.target.value)}
              placeholder={copy.qr.locationPlaceholder}
              maxLength={120}
              disabled={editSaving}
            />
          </Field>
          <VenueLocationFields
            idPrefix={`${baseId}-edit`}
            value={editVenue}
            onChange={setEditVenue}
            disabled={editSaving}
            copy={copy}
          />
          <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-line bg-surface-2/40 px-3.5 py-3">
            <input
              type="checkbox"
              checked={editActive}
              onChange={(event) => setEditActive(event.target.checked)}
              disabled={editSaving}
              className="h-4 w-4 shrink-0 rounded border-line accent-brand-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
            />
            <span className="text-[13px] font-medium text-ink">{copy.qr.activeField}</span>
          </label>
        </div>
      </Modal>

      <ConfirmModal
        open={deactivateTarget !== null}
        title={copy.qr.deactivateTitle}
        description={
          deactivateTarget
            ? interpolate(copy.qr.deactivateBody, { name: qrName(deactivateTarget, copy) })
            : undefined
        }
        confirmLabel={copy.qr.deactivateConfirm}
        cancelLabel={copy.common.cancel}
        loading={deactivateBusy}
        onConfirm={() => void handleDeactivate()}
        onClose={() => {
          if (!deactivateBusy) {
            setDeactivateTarget(null);
            setDeactivateError(null);
          }
        }}
      >
        {deactivateError ? (
          <p
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-danger-600/30 bg-danger-50 px-3 py-2.5 text-[13px] leading-snug text-danger-800 dark:bg-danger-900/25 dark:text-danger-200"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span className="min-w-0 break-words">{deactivateError}</span>
          </p>
        ) : null}
      </ConfirmModal>

      <ConfirmModal
        open={deleteTarget !== null}
        title={copy.qr.deleteTitle}
        description={
          deleteTarget
            ? interpolate(copy.qr.deleteBody, { name: qrName(deleteTarget, copy) })
            : undefined
        }
        confirmLabel={deleteBusy ? copy.qr.deleting : copy.qr.deleteConfirm}
        cancelLabel={copy.common.cancel}
        loading={deleteBusy}
        onConfirm={() => void handleDelete()}
        onClose={() => {
          if (!deleteBusy) {
            setDeleteTarget(null);
            setDeleteError(null);
          }
        }}
      >
        {deleteError ? (
          <p
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-danger-600/30 bg-danger-50 px-3 py-2.5 text-[13px] leading-snug text-danger-800 dark:bg-danger-900/25 dark:text-danger-200"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span className="min-w-0 break-words">{deleteError}</span>
          </p>
        ) : null}
      </ConfirmModal>
    </div>
  );
}

export default QrPosterTab;
