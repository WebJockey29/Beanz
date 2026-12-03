import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { SCAN_VISION_MAX_BYTES } from '@beanz/shared';
import { BeanForm } from '../components/BeanForm';
import { Icon } from '../components/Icon';
import { ScreenHeader } from '../components/ScreenHeader';
import { Notice } from '../components/States';
import { isHeic, prepareScanImage } from '../lib/image';
import { SCAN_ERROR_KINDS, scanErrorKind, scanErrorView, toScanReview, type ScanErrorKind, type ScanReview } from '../lib/scan-result';
import { useSync } from '../lib/sync';
import { useActions } from '../data/store';
import { useToast } from '../lib/toast';
import { enqueueScan, getQueuedScan, listQueuedScans, queuedBlob, removeQueuedScan, SCAN_QUEUE_EVENT, type QueuedScan } from '../data/scan-queue';
import { scanEvidence, scanResult } from '../mock/data';

type Stage = 'capture' | 'uploading' | 'review' | 'error';
const STAGES: Stage[] = ['capture', 'uploading', 'review', 'error'];

type Photo = { blob: Blob; filename: string };

/** Share of the bar for sending the bytes; the rest creeps forward while the label is read. */
const UPLOAD_SHARE = 40;
const READING_CAP = 94;

/**
 * Scan flow (docs/UX_DESIGN.md §5.2): capture → prepare (downscale, JPEG, EXIF stripped) →
 * upload with progress → review the extracted profile → save. Offline, the photo can be saved
 * and is scanned automatically when the device is back online (ScanQueueRunner).
 *
 * Demo flags: `?stage=capture|uploading|review|error`, `&error=<kind>` with `stage=error`,
 * `?queued=<id>` opens a photo saved for later.
 */
export function ScanScreen() {
  const [params] = useSearchParams();
  const forced = params.get('stage') as Stage | null;
  const forcedStage = forced && STAGES.includes(forced) ? forced : null;
  const forcedError = params.get('error') as ScanErrorKind | null;
  const queuedParam = params.get('queued');

  const [stage, setStage] = useState<Stage>(forcedStage ?? 'capture');
  const [progress, setProgress] = useState(forcedStage === 'uploading' ? 64 : 0);
  const [phase, setPhase] = useState<'preparing' | 'uploading' | 'reading'>(forcedStage === 'uploading' ? 'reading' : 'preparing');
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [review, setReview] = useState<ScanReview | null>(() =>
    forcedStage === 'review' ? toScanReview({ ...scanResult, evidence: scanEvidence } as typeof scanResult) : null,
  );
  const [errorKind, setErrorKind] = useState<ScanErrorKind>(forcedError && SCAN_ERROR_KINDS.includes(forcedError) ? forcedError : 'unreadable');
  const [queued, setQueued] = useState<QueuedScan[]>([]);
  const [queuedId, setQueuedId] = useState<string | null>(null);
  /** `GET /api/health` → `scanReady` (false: no vision key on the server). `?scanReady=0` forces it. */
  const [scanReady, setScanReady] = useState<boolean>(params.get('scanReady') !== '0');

  const camera = useRef<HTMLInputElement>(null);
  const library = useRef<HTMLInputElement>(null);
  const later = useRef(false);
  const abort = useRef<AbortController | null>(null);
  const creep = useRef<ReturnType<typeof setInterval>>(undefined);

  const { online } = useSync();
  const navigate = useNavigate();
  const toast = useToast();
  const actions = useActions();

  /* Preview URL follows the current photo. */
  useEffect(() => {
    if (!photo) return setPreview(null);
    const url = URL.createObjectURL(photo.blob);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  /* Is scanning set up on the server? Unknown/offline counts as yes (the upload says otherwise). */
  const forcedNotReady = params.get('scanReady') === '0';
  useEffect(() => {
    if (forcedNotReady || !online) return;
    let live = true;
    import('../data/api')
      .then(({ apiClient }) => apiClient.health())
      .then((h) => live && setScanReady(h.scanReady !== false))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [online, forcedNotReady]);

  /* Photos saved for later (count on the capture screen). */
  const refreshQueue = useCallback(() => {
    listQueuedScans()
      .then(setQueued)
      .catch(() => setQueued([]));
  }, []);
  useEffect(() => {
    refreshQueue();
    window.addEventListener(SCAN_QUEUE_EVENT, refreshQueue);
    return () => window.removeEventListener(SCAN_QUEUE_EVENT, refreshQueue);
  }, [refreshQueue]);

  /* `?queued=<id>`: open a photo that was scanned in the background. */
  useEffect(() => {
    if (!queuedParam) return;
    let live = true;
    getQueuedScan(queuedParam)
      .then((e) => {
        if (!live || !e) return;
        setQueuedId(e.id);
        setPhoto({ blob: queuedBlob(e), filename: e.filename });
        if (e.status === 'ready' && e.result) {
          const r = toScanReview(e.result);
          if (r.unreadable) fail('unreadable');
          else {
            setReview(r);
            setStage('review');
          }
        } else if (e.status === 'failed') fail(e.errorKind ?? 'unreadable');
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queuedParam]);

  /* Stop an in-flight upload when leaving the screen. */
  useEffect(
    () => () => {
      abort.current?.abort();
      clearInterval(creep.current);
    },
    [],
  );

  function fail(kind: ScanErrorKind) {
    clearInterval(creep.current);
    setErrorKind(kind);
    setStage('error');
  }

  function backToCapture() {
    abort.current?.abort();
    clearInterval(creep.current);
    if (queuedId) void removeQueuedScan(queuedId).catch(() => undefined);
    setQueuedId(null);
    setPhoto(null);
    setReview(null);
    setStage('capture');
  }

  async function saveForLater(p: Photo) {
    try {
      await enqueueScan(p.blob, p.filename);
      toast.show({ message: "Photo saved. Beanz reads it as soon as you're back online." });
    } catch {
      toast.show({ message: "Couldn't save the photo on this phone. Enter the details by hand instead." });
    }
    setPhoto(null);
    setStage('capture');
  }

  async function upload(p: Photo) {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    clearInterval(creep.current);
    setStage('uploading');
    setPhase('uploading');
    setProgress(2);
    // The vision server takes JPEG/PNG/WebP up to 3.75 MiB; catch the rest here without uploading.
    if (p.blob.size > SCAN_VISION_MAX_BYTES) return fail('too_large');
    if (await isHeic(p.blob)) return fail('unsupported');

    // The bar never stalls: it creeps toward the current phase's ceiling, and real upload
    // progress (when the browser reports it) pushes it forward. Some browsers only report
    // upload completion late, so "Reading the label" also starts after a short pause.
    let reading = false;
    const startReading = () => {
      if (reading) return;
      reading = true;
      setPhase('reading');
      setProgress((x) => Math.max(x, UPLOAD_SHARE));
    };
    creep.current = setInterval(() => setProgress((x) => x + ((reading ? READING_CAP : UPLOAD_SHARE - 4) - x) * (reading ? 0.07 : 0.12)), 250);
    const readingFallback = setTimeout(startReading, 2500);
    controller.signal.addEventListener('abort', () => clearTimeout(readingFallback));
    try {
      const { uploadScan } = await import('../data/scan-upload');
      const res = await uploadScan(p.blob, p.filename, {
        signal: controller.signal,
        onProgress: (ph, f) => (ph === 'reading' || f >= 1 ? startReading() : setProgress((x) => Math.max(x, f * UPLOAD_SHARE))),
      }).finally(() => clearTimeout(readingFallback));
      if (controller.signal.aborted) return;
      clearInterval(creep.current);
      const r = toScanReview(res);
      if (r.unreadable) return fail('unreadable');
      setProgress(100);
      setReview(r);
      setStage('review');
    } catch (e) {
      if (controller.signal.aborted || (e as { code?: string })?.code === 'cancelled') return;
      fail(scanErrorKind(e));
    }
  }

  async function onFile(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = ''; // the same photo can be picked again after a retake
    if (!file) return;
    const saveLater = later.current || !online;
    later.current = false;
    setStage('uploading');
    setPhase('preparing');
    setProgress(0);
    const prepared = await prepareScanImage(file);
    const p = { blob: prepared.blob, filename: prepared.filename };
    setPhoto(p);
    // Only a JPEG/PNG/WebP the server can read is worth sending or saving for later.
    if (!prepared.processed && (await isHeic(prepared.blob))) return fail('unsupported');
    if (p.blob.size > SCAN_VISION_MAX_BYTES) return fail('too_large');
    if (saveLater) return saveForLater(p);
    void upload(p);
  }

  function takeLater() {
    later.current = true;
    camera.current?.click();
  }

  const pending = queued.filter((q) => q.status === 'pending');
  const done = queued.filter((q) => q.status !== 'pending');
  const lowCount = review?.flagged.length ?? 0;
  const err = scanErrorView(errorKind);

  return (
    <>
      <ScreenHeader title={stage === 'review' ? 'Check the details' : 'Scan a bag'} back="/beans" />

      <input ref={camera} type="file" accept="image/*" capture="environment" hidden data-testid="scan-file-input" onChange={(e) => void onFile(e.currentTarget)} />
      <input ref={library} type="file" accept="image/*" hidden data-testid="scan-library-input" onChange={(e) => void onFile(e.currentTarget)} />

      {stage === 'capture' && (
        <div className="scan">
          {!scanReady && (
            <Notice tone="info" icon="pencil" testid="scan-not-ready">
              Scanning isn't set up yet. Enter the details by hand for now; it takes about a minute.
            </Notice>
          )}
          {scanReady && !online && (
            <Notice tone="warn" icon="cloudOff" testid="scan-offline">
              You're offline, so the label can't be read right now. Take the photo anyway and Beanz reads it when you're back online, or enter the details by hand.
            </Notice>
          )}
          {done.length > 0 && (
            <Notice tone="info" icon="check" testid="scan-queued-ready">
              <span className="notice__row">
                <span>{done.length === 1 ? 'A saved photo has been read.' : `${done.length} saved photos have been read.`}</span>
                <button type="button" className="notice__action" data-testid="scan-queued-open" onClick={() => navigate(`/beans/scan?queued=${encodeURIComponent(done[0]!.id)}`)}>
                  Check details
                </button>
              </span>
            </Notice>
          )}
          {pending.length > 0 && (
            <Notice tone="info" icon="cloud" testid="scan-queued">
              {pending.length === 1 ? '1 photo is' : `${pending.length} photos are`} waiting to be read.{' '}
              {online ? 'Reading now…' : "It's read automatically when you're back online."}
            </Notice>
          )}
          <button type="button" className={`viewfinder${online && scanReady ? '' : ' viewfinder--compact'}`} data-testid="scan-take-photo" disabled={!online || !scanReady} onClick={() => camera.current?.click()}>
            <span className="viewfinder__corners" aria-hidden="true" />
            <Icon name="camera" size={40} />
            <span className="viewfinder__title">Take a photo of the label</span>
            <span className="viewfinder__hint">Front of the bag, label flat, in good light</span>
          </button>
          <div className="stack-2">
            {!online && scanReady && (
              <button type="button" className="button button--primary button--block" data-testid="scan-save-later" onClick={takeLater}>
                <Icon name="camera" />
                Take photo, scan later
              </button>
            )}
            <button type="button" className="button button--secondary button--block" data-testid="scan-choose-photo" disabled={!online || !scanReady} onClick={() => library.current?.click()}>
              <Icon name="image" />
              Choose from photos
            </button>
            <Link to="/beans/new" className={`button button--block ${scanReady ? 'button--quiet' : 'button--primary'}`} data-testid="scan-manual">
              Enter details by hand
            </Link>
          </div>
        </div>
      )}

      {stage === 'uploading' && (
        <div className="scan scan--progress" data-testid="scan-uploading">
          <div className="scan__thumb">{preview ? <img src={preview} alt="Your photo of the bag" /> : <Icon name="image" size={40} />}</div>
          <p className="scan__status" id="scan-status" aria-live="polite">
            {phase === 'preparing' ? 'Preparing photo' : phase === 'uploading' ? 'Uploading photo' : 'Reading the label'}
          </p>
          <div className="progress" role="progressbar" aria-labelledby="scan-status" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)}>
            <span style={{ width: `${progress}%` }} />
          </div>
          <p className="scan__hint">{phase === 'reading' ? 'This usually takes a few seconds.' : 'Photos are shrunk on your phone first, and location data is removed.'}</p>
          <button type="button" className="button button--quiet" data-testid="scan-cancel" onClick={backToCapture}>
            Cancel
          </button>
        </div>
      )}

      {stage === 'error' && (
        <div className="scan">
          <div className={`state${err.kind === 'not_set_up' ? '' : ' state--error'}`} role="alert" data-testid="error-state" data-kind={err.kind}>
            <span className="state__icon">
              <Icon name={err.kind === 'offline' ? 'cloudOff' : err.kind === 'not_set_up' ? 'pencil' : err.kind === 'locked' ? 'key' : 'alert'} size={28} />
            </span>
            <h2 className="state__title">{err.title}</h2>
            <p className="state__body">{err.body}</p>
          </div>
          <div className="stack-2">
            {err.primary === 'retake' && (
              <button type="button" className="button button--primary button--block" data-testid="scan-retake" onClick={backToCapture}>
                <Icon name="camera" />
                Retake photo
              </button>
            )}
            {err.primary === 'retry' && (
              <button type="button" className="button button--primary button--block" data-testid="scan-retry" disabled={!photo} onClick={() => photo && void upload(photo)}>
                Try again
              </button>
            )}
            {err.primary === 'queue' && (
              <button type="button" className="button button--primary button--block" data-testid="scan-error-save-later" disabled={!photo} onClick={() => photo && void saveForLater(photo)}>
                Save photo, scan later
              </button>
            )}
            {err.primary === 'code' && (
              <button type="button" className="button button--primary button--block" data-testid="scan-enter-code" onClick={() => actions.openAccessSheet()}>
                <Icon name="key" />
                Enter access code
              </button>
            )}
            {err.canRetry && (
              <button type="button" className="button button--secondary button--block" data-testid="scan-retry" disabled={!photo || !online} onClick={() => photo && void upload(photo)}>
                Try again
              </button>
            )}
            {err.primary !== 'retake' && err.primary !== 'manual' && err.kind !== 'offline' && (
              <button type="button" className="button button--secondary button--block" data-testid="scan-retake" onClick={backToCapture}>
                Retake photo
              </button>
            )}
            <Link
              to="/beans/new"
              className={`button button--block ${err.primary === 'manual' ? 'button--primary' : 'button--quiet'}`}
              data-testid="scan-error-manual"
            >
              Enter details by hand
            </Link>
          </div>
        </div>
      )}

      {stage === 'review' && review && (
        <div className="scan-review">
          <Notice tone={lowCount ? 'warn' : 'info'} icon={lowCount ? 'alert' : 'check'} testid="scan-summary">
            {lowCount
              ? `We read the label. ${lowCount} field${lowCount === 1 ? ' needs' : 's need'} a quick check before you save.`
              : 'We read the label. Check the details and save.'}
            {review.warnings.length > 0 && (
              <ul className="scan-warnings" data-testid="scan-warnings">
                {review.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            )}
          </Notice>
          <BeanForm
            draft={review.draft}
            confidence={review.confidence}
            flagged={review.flagged}
            evidence={review.evidence}
            source="scan"
            submitLabel="Save bean"
            onSubmit={async (bean) => {
              // Same save path as manual entry: bean + a bag on the active machine.
              await actions.addBean(bean);
              if (queuedId) await removeQueuedScan(queuedId).catch(() => undefined);
              toast.show({ message: `${bean.name} saved. Here's your starting grind.` });
              navigate('/');
            }}
            secondary={
              <button type="button" className="button button--quiet button--block" data-testid="scan-review-retake" onClick={backToCapture}>
                Retake photo
              </button>
            }
          />
        </div>
      )}
    </>
  );
}
