import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { BeanForm, LOW_CONFIDENCE } from '../components/BeanForm';
import { Icon } from '../components/Icon';
import { ScreenHeader } from '../components/ScreenHeader';
import { ErrorState, Notice } from '../components/States';
import { downscaleImage } from '../lib/image';
import { useSync } from '../lib/sync';
import { useActions } from '../data/store';
import { useToast } from '../lib/toast';
import { scanResult } from '../mock/data';

type Stage = 'capture' | 'uploading' | 'review' | 'error';
const STAGES: Stage[] = ['capture', 'uploading', 'review', 'error'];

/**
 * Scan flow: capture → upload with progress → review the extracted profile → save.
 * Phase 0 simulates the upload and returns the mock ScanResponse; Phase 3 posts the
 * downscaled JPEG through the typed client (api.scan).
 */
export function ScanScreen() {
  const [params] = useSearchParams();
  const forced = params.get('stage') as Stage | null;
  const [stage, setStage] = useState<Stage>(forced && STAGES.includes(forced) ? forced : 'capture');
  const [progress, setProgress] = useState(forced === 'uploading' ? 64 : 0);
  const [preview, setPreview] = useState<string | null>(null);
  const camera = useRef<HTMLInputElement>(null);
  const library = useRef<HTMLInputElement>(null);
  const { online } = useSync();
  const navigate = useNavigate();
  const toast = useToast();
  const actions = useActions();

  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);

  useEffect(() => {
    if (stage !== 'uploading' || forced === 'uploading') return;
    const id = setInterval(() => {
      setProgress((p) => {
        if (p >= 100) {
          clearInterval(id);
          setStage('review');
          return 100;
        }
        return p + 8;
      });
    }, 90);
    return () => clearInterval(id);
  }, [stage, forced]);

  async function onFile(file: File | undefined) {
    if (!file) return;
    let blob: Blob = file;
    try {
      blob = await downscaleImage(file);
    } catch {
      // createImageBitmap is missing on some older browsers; upload the original instead.
    }
    setPreview(URL.createObjectURL(blob));
    setProgress(0);
    setStage('uploading');
  }

  const lowCount = Object.values(scanResult.confidence).filter((c) => c < LOW_CONFIDENCE).length;

  return (
    <>
      <ScreenHeader title={stage === 'review' ? 'Check the details' : 'Scan a bag'} back="/beans" />

      {stage === 'capture' && (
        <div className="scan">
          {!online && (
            <Notice tone="warn" icon="cloudOff" testid="scan-offline">
              Scanning needs a connection. Enter the details by hand now, or scan when you're back online.
            </Notice>
          )}
          <button type="button" className="viewfinder" data-testid="scan-take-photo" disabled={!online} onClick={() => camera.current?.click()}>
            <span className="viewfinder__corners" aria-hidden="true" />
            <Icon name="camera" size={40} />
            <span className="viewfinder__title">Take a photo of the label</span>
            <span className="viewfinder__hint">Front of the bag, label flat, in good light</span>
          </button>
          <input ref={camera} type="file" accept="image/*" capture="environment" hidden data-testid="scan-file-input" onChange={(e) => onFile(e.target.files?.[0])} />
          <input ref={library} type="file" accept="image/*" hidden data-testid="scan-library-input" onChange={(e) => onFile(e.target.files?.[0])} />
          <div className="stack-2">
            <button type="button" className="button button--secondary button--block" data-testid="scan-choose-photo" disabled={!online} onClick={() => library.current?.click()}>
              <Icon name="image" />
              Choose from photos
            </button>
            <Link to="/beans/new" className="button button--quiet button--block" data-testid="scan-manual">
              Enter details by hand
            </Link>
          </div>
        </div>
      )}

      {stage === 'uploading' && (
        <div className="scan scan--progress" data-testid="scan-uploading">
          <div className="scan__thumb">{preview ? <img src={preview} alt="Your photo of the bag" /> : <Icon name="image" size={40} />}</div>
          <p className="scan__status" id="scan-status">
            {progress < 60 ? 'Uploading photo' : 'Reading the label'}
          </p>
          <div className="progress" role="progressbar" aria-labelledby="scan-status" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
            <span style={{ width: `${progress}%` }} />
          </div>
          <button type="button" className="button button--quiet" data-testid="scan-cancel" onClick={() => setStage('capture')}>
            Cancel
          </button>
        </div>
      )}

      {stage === 'error' && (
        <div className="scan">
          <ErrorState title="Couldn't read this label" body="The photo may be blurry, or the label curves away from the camera. Try again in brighter light, or enter the details by hand." />
          <div className="stack-2">
            <button type="button" className="button button--primary button--block" data-testid="scan-retake" onClick={() => setStage('capture')}>
              Retake photo
            </button>
            <Link to="/beans/new" className="button button--quiet button--block" data-testid="scan-error-manual">
              Enter details by hand
            </Link>
          </div>
        </div>
      )}

      {stage === 'review' && (
        <div className="scan-review">
          <Notice tone={lowCount ? 'warn' : 'info'} icon={lowCount ? 'alert' : 'check'} testid="scan-summary">
            {lowCount
              ? `We read the label. ${lowCount} field${lowCount === 1 ? ' needs' : 's need'} a quick check before you save.`
              : 'We read the label. Check the details and save.'}
          </Notice>
          <BeanForm
            draft={scanResult.profile}
            confidence={scanResult.confidence}
            source="scan"
            submitLabel="Save bean"
            onSubmit={async (bean) => {
              // Same save path as manual entry: bean + a bag on the active machine.
              await actions.addBean(bean);
              toast.show({ message: `${bean.name} saved. Here's your starting grind.` });
              navigate('/');
            }}
            secondary={
              <button type="button" className="button button--quiet button--block" data-testid="scan-review-retake" onClick={() => setStage('capture')}>
                Retake photo
              </button>
            }
          />
        </div>
      )}
    </>
  );
}
