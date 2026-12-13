const { spawn } = require('child_process');
const fs = require('fs/promises');
const path = require('path');

// Optional dependency: absent (or unsupported platform) = null, falls back to PATH.
let bundledFfmpegPath = null;
try {
    bundledFfmpegPath = require('ffmpeg-static');
} catch (err) {
    bundledFfmpegPath = null;
}

/*
|--------------------------------------------------------------------------
| STRIP VIDEO AUDIO
|--------------------------------------------------------------------------
| Rewrites a temp video file without its audio track. The video stream is
| copied as-is (-c copy), so it is fast and loses no quality. The ffmpeg
| binary used is, in order: FFMPEG_PATH (.env), the one bundled by the
| ffmpeg-static npm package, then "ffmpeg" on PATH.
*/

const FFMPEG_TIMEOUT_MS = 5 * 60 * 1000;

const runFfmpeg = (args) => new Promise((resolve, reject) => {
    const child = spawn(process.env.FFMPEG_PATH || bundledFfmpegPath || 'ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), FFMPEG_TIMEOUT_MS);
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-2000); });
    child.on('error', (err) => {
        clearTimeout(timer);
        reject(err.code === 'ENOENT' ? new Error('ffmpeg is not installed on the server (run npm install, or set FFMPEG_PATH).') : err);
    });
    child.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) resolve();
        else reject(new Error(`ffmpeg failed (exit ${code}): ${stderr.trim().split('\n').slice(-2).join(' ')}`));
    });
});

// Replaces file.path (a multer disk file) with an audio-free copy and updates
// file.path / file.size. The original temp file is removed.
const stripAudioFromUploadedFile = async (file) => {
    try {
        const { dir, name, ext } = path.parse(file.path);
        const outputPath = path.join(dir, `${name}.noaudio${ext}`);
        try {
            await runFfmpeg(['-y', '-i', file.path, '-map', '0:v', '-map', '0:s?', '-c', 'copy', '-an', outputPath]);
        } catch (err) {
            await fs.unlink(outputPath).catch(() => {});
            throw err;
        }
        await fs.unlink(file.path).catch(() => {});
        file.path = outputPath;
        file.size = (await fs.stat(outputPath)).size;
        return file;
    } catch (err) {
        throw err;
    }
};

module.exports = { stripAudioFromUploadedFile };
