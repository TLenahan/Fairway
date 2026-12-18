import { requireNativeModule, requireNativeView } from 'expo';
import { Platform, ViewProps } from 'react-native';

/** What the camera is filming at; the size is for the device held upright. */
export interface FilmingFormat {
  fps: number;
  width: number;
  height: number;
}

/** A clip cut from the pre-roll buffer. */
export interface SavedClip {
  /** file:// URI of the .mp4 */
  uri: string;
  /** Unix ms of the clip's first frame — may be later than asked */
  startMs: number;
  durationMs: number;
  /** display size, the way the device was held when it was saved */
  width: number;
  height: number;
}

/** A clip cut from another clip. */
export interface TrimmedClip {
  uri: string;
  /** where it starts in the source clip, ms */
  fromMs: number;
  durationMs: number;
}

/** A clip's sound in short frames (see impact.ts). */
export interface ClipSound {
  frameMs: number;
  energy: number[];
  sharp: number[];
}

export interface CameraHealth {
  /** frames the camera or the encoder dropped since filming started */
  droppedFrames: number;
  /** the system paused the camera (another app, the app backgrounded) */
  interrupted: boolean;
  /** the session failed and stopped; restart filming */
  error?: string;
  /** heat: nominal, fair, serious, critical or shutdown */
  pressure: string;
}

export interface UploadResult {
  status: number;
  body: string;
}

interface SwingCameraNative {
  requestPermissions(): Promise<{ camera: boolean; microphone: boolean }>;
  start(options: {
    maxFps: number;
    segmentSeconds: number;
    keepSeconds: number;
  }): Promise<FilmingFormat>;
  stop(): Promise<void>;
  saveWindow(startMs: number, endMs: number): Promise<SavedClip>;
  listen(fileUri: string): Promise<ClipSound>;
  trim(fileUri: string, fromMs: number, toMs: number): Promise<TrimmedClip>;
  /** the hub's `host:port` from Bonjour, or null when none answers */
  findHub(timeoutMs: number): Promise<string | null>;
  upload(url: string, fileUri: string): Promise<UploadResult>;
  /**
   * Apple Vision body pose over [fromMs, toMs] of a saved clip, sampled at up
   * to maxFps. Resolves with a SwingPose (@golf/types), unchecked.
   */
  trackBody(
    fileUri: string,
    fromMs: number,
    toMs: number,
    maxFps: number,
  ): Promise<unknown>;
  deleteFile(fileUri: string): void;
  health(): CameraHealth;
}

/** The iPhone swing camera. Null off iOS: there is no Android camera yet. */
export const SwingCamera: SwingCameraNative | null =
  Platform.OS === 'ios'
    ? requireNativeModule<SwingCameraNative>('SwingCamera')
    : null;

/** Live preview of the swing camera (iOS only; render nothing elsewhere). */
export const SwingCameraPreview =
  Platform.OS === 'ios' ? requireNativeView<ViewProps>('SwingCamera') : null;
