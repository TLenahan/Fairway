/**
 * Keeps the swing videos of one shot on the same moment of the swing. Each
 * clip knows where its impact is (from the strike's sound), so "the same
 * moment" is the same time before or after impact, whichever camera it is.
 *
 * The first video added leads. Play, pause, scrub or a speed change on any
 * video moves the leader, and the others follow it on every animation frame.
 */

/** Where a follower belongs when the leader is at `leaderTime` (seconds). */
export function alignedTime(
  leaderTime: number,
  leaderImpact: number,
  followerImpact: number,
  followerDuration: number,
): number {
  const time = leaderTime - leaderImpact + followerImpact;
  const end = Number.isFinite(followerDuration) ? followerDuration : time;
  return Math.min(Math.max(time, 0), end);
}

/** Paused, they agree to within a frame at 240 fps; playing, close enough to look locked. */
export function allowedDrift(paused: boolean): number {
  return paused ? 1 / 240 : 0.05;
}

/** The speeds both videos can be slowed to together. */
export const SWING_SPEEDS = [1, 0.5, 0.25, 0.125] as const;

/** A change the sync made itself shows up as an event; this long after, it is ignored. */
const OWN_CHANGE_MS = 300;

/** What the sync needs of a video element. */
export interface SyncedVideo {
  currentTime: number;
  readonly duration: number;
  readonly paused: boolean;
  playbackRate: number;
  play(): Promise<void>;
  pause(): void;
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
}

const USER_EVENTS = ['play', 'pause', 'seeking', 'ratechange'] as const;

export class SwingSync {
  /** each video's impact, in seconds from its start */
  private readonly impacts = new Map<SyncedVideo, number>();
  /** each video's frame rate, for stepping a frame */
  private readonly rates = new Map<SyncedVideo, number>();
  private readonly ownChange = new Map<SyncedVideo, number>();
  private frame = 0;

  constructor(
    private readonly now: () => number = () => performance.now(),
    private readonly schedule: (tick: () => void) => number = (tick) =>
      requestAnimationFrame(tick),
    private readonly cancel: (id: number) => void = (id) =>
      cancelAnimationFrame(id),
  ) {}

  /** Adds a video; the returned function takes it out again. */
  add(video: SyncedVideo, impactSeconds: number, fps: number): () => void {
    this.impacts.set(video, impactSeconds);
    this.rates.set(video, fps);
    const onUser = (event: Event): void => this.userChanged(video, event.type);
    for (const type of USER_EVENTS) video.addEventListener(type, onUser);
    if (this.frame === 0) this.frame = this.schedule(this.tick);
    return () => {
      for (const type of USER_EVENTS) video.removeEventListener(type, onUser);
      this.impacts.delete(video);
      this.rates.delete(video);
      this.ownChange.delete(video);
      if (this.impacts.size === 0 && this.frame !== 0) {
        this.cancel(this.frame);
        this.frame = 0;
      }
    };
  }

  /** Pauses every video on its impact. */
  toImpact(): void {
    for (const [video, impact] of this.impacts) {
      this.mark(video);
      video.pause();
      video.currentTime = impact;
    }
  }

  /** Plays or pauses every video together. */
  playPause(): void {
    const leader = this.leader();
    if (!leader) return;
    this.mark(leader);
    if (leader.paused) void leader.play().catch(() => undefined);
    else leader.pause();
  }

  /** Pauses and moves every video by `frames` of the leading video. */
  step(frames: number): void {
    const leader = this.leader();
    if (!leader) return;
    const seconds = frames / (this.rates.get(leader) || 120);
    this.mark(leader);
    leader.pause();
    leader.currentTime = Math.min(
      Math.max(leader.currentTime + seconds, 0),
      Number.isFinite(leader.duration) ? leader.duration : leader.currentTime + seconds,
    );
  }

  /** Plays every video at `rate` times real speed. */
  setSpeed(rate: number): void {
    for (const video of this.impacts.keys()) {
      this.mark(video);
      video.playbackRate = rate;
    }
  }

  private leader(): SyncedVideo | null {
    return this.impacts.keys().next().value ?? null;
  }

  private mark(video: SyncedVideo): void {
    this.ownChange.set(video, this.now());
  }

  private ours(video: SyncedVideo): boolean {
    const at = this.ownChange.get(video);
    return at !== undefined && this.now() - at < OWN_CHANGE_MS;
  }

  /** A follower the user drove hands the change to the leader. */
  private userChanged(video: SyncedVideo, type: string): void {
    const leader = this.leader();
    if (!leader || video === leader || this.ours(video)) return;
    this.mark(leader);
    switch (type) {
      case 'play':
        void leader.play().catch(() => undefined);
        return;
      case 'pause':
        leader.pause();
        return;
      case 'ratechange':
        leader.playbackRate = video.playbackRate;
        return;
      case 'seeking':
        leader.currentTime = alignedTime(
          video.currentTime,
          this.impacts.get(video) ?? 0,
          this.impacts.get(leader) ?? 0,
          leader.duration,
        );
        return;
    }
  }

  /** Brings every follower to the leader. */
  private readonly tick = (): void => {
    const leader = this.leader();
    if (leader) {
      const leaderImpact = this.impacts.get(leader) ?? 0;
      for (const [video, impact] of this.impacts) {
        if (video === leader) continue;
        if (video.playbackRate !== leader.playbackRate) {
          this.mark(video);
          video.playbackRate = leader.playbackRate;
        }
        if (video.paused !== leader.paused) {
          this.mark(video);
          if (leader.paused) video.pause();
          else void video.play().catch(() => undefined);
        }
        const target = alignedTime(
          leader.currentTime,
          leaderImpact,
          impact,
          video.duration,
        );
        if (Math.abs(video.currentTime - target) > allowedDrift(leader.paused)) {
          this.mark(video);
          video.currentTime = target;
        }
      }
    }
    this.frame = this.impacts.size > 0 ? this.schedule(this.tick) : 0;
  };
}

