import { randomUUID } from 'node:crypto';
import { link, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, normalize, sep } from 'node:path';

import { CaptureRequest, Clip } from '@golf/types';

/**
 * Where clip bytes live. The database holds a path RELATIVE to this root so a
 * data-dir move (FAIRWAY_DATA_DIR) does not orphan every row; only this module
 * ever turns one back into an absolute path.
 *
 * Files are named after the capture request, not the clip row: the request id
 * exists before the bytes do, it is already unique and single-use, and naming
 * the file after it keeps a stray file on disk traceable to the ask that
 * produced it.
 */
export interface ClipStore {
  /** Bytes → disk. Returns the relative path to persist on the clip row. */
  write(request: CaptureRequest, bytes: Buffer): Promise<string>;
  /**
   * A frame set → one directory named for the request. Returns that
   * directory's relative path. Names must already be validated
   * (ImpactFrameNameSchema); this only guarantees they stay inside it.
   */
  writeFrames(
    request: CaptureRequest,
    frames: { name: string; bytes: Buffer }[],
  ): Promise<string>;
  /**
   * A clip's tracked pose, beside its video as `<clip>.pose.json`. Returns
   * the absolute path, or null when the clip already has one: a pose is
   * written once, like the clip it belongs to.
   */
  writePose(clip: Clip, bytes: Buffer): Promise<string | null>;
  /** Where a clip's pose lives, whether or not it has one yet. */
  posePath(clip: Clip): string;
  /** Relative path → absolute, refusing anything that escapes the root. */
  resolve(relativePath: string): string;
  /** Deletes a clip's file; one already gone is fine. */
  remove(relativePath: string): Promise<void>;
}

/** A clip path that tried to leave the clips directory. */
export class ClipPathError extends Error {
  constructor(relativePath: string) {
    super(`Clip path escapes the clips directory: ${relativePath}`);
    this.name = 'ClipPathError';
  }
}

export function createClipStore(clipsDir: string): ClipStore {
  const resolve = (relativePath: string): string => {
    const absolute = normalize(join(clipsDir, relativePath));
    // The paths this store writes are always safe. This guards the read side,
    // where the id comes off the wire: a row is only as trustworthy as
    // whatever wrote it, and serving arbitrary files off the hub's disk is
    // not a failure worth risking on that.
    if (absolute !== clipsDir && !absolute.startsWith(clipsDir + sep)) {
      throw new ClipPathError(relativePath);
    }
    return absolute;
  };

  const posePath = (clip: Clip): string =>
    resolve(clip.path.replace(/\.mp4$/, '') + '.pose.json');

  return {
    resolve,
    posePath,

    async writePose(clip, bytes) {
      const absolute = posePath(clip);
      await mkdir(dirname(absolute), { recursive: true });
      // Written whole to a private name, then linked into place: the link
      // fails if a pose is already there, so two uploads racing for one clip
      // cannot both land, and a reader never sees half a file.
      const partial = `${absolute}.${randomUUID()}.part`;
      await writeFile(partial, bytes);
      try {
        await link(partial, absolute);
        return absolute;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'EEXIST') return null;
        throw err;
      } finally {
        await rm(partial, { force: true });
      }
    },

    async remove(relativePath) {
      await rm(resolve(relativePath), { force: true });
    },

    async write(request, bytes) {
      const relativePath = `${request.sessionId}/${request.id}.mp4`;
      const absolute = resolve(relativePath);
      await mkdir(dirname(absolute), { recursive: true });
      // Write-then-rename: a clip row points at a complete file or the row
      // does not exist. A half-written mp4 that the DB swears is 9 seconds of
      // swing would fail in the pose worker, a phase away from the cause.
      const partial = `${absolute}.part`;
      await writeFile(partial, bytes);
      await rename(partial, absolute);
      return relativePath;
    },

    async writeFrames(request, frames) {
      const relativePath = `${request.sessionId}/${request.id}`;
      const absolute = resolve(relativePath);
      // Same complete-or-absent rule as a clip, for the whole set: write into
      // a sibling directory and rename it into place, so the row never points
      // at a directory missing half its frames.
      const partial = `${absolute}.part`;
      await rm(partial, { recursive: true, force: true });
      await mkdir(partial, { recursive: true });
      for (const frame of frames) {
        const target = normalize(join(partial, frame.name));
        if (dirname(target) !== partial) throw new ClipPathError(frame.name);
        await writeFile(target, frame.bytes);
      }
      await rename(partial, absolute);
      return relativePath;
    },
  };
}
