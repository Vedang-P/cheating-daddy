// Run only on the Check setup page. Do not feed probe streams to the answer pipeline.
function status(ok, good, bad) {
    return ok ? { status: 'ok', detail: good } : { status: 'error', detail: bad };
}

async function probe(open, inspect, signal, timeoutMs) {
    let stream,
        done = false,
        timer,
        cancel;
    const stop = s => s?.getTracks?.().forEach(t => t.stop());
    try {
        const expired = new Promise((_, reject) => {
            cancel = () => reject(Error('Probe cancelled'));
            timer = setTimeout(cancel, timeoutMs);
            signal?.addEventListener('abort', cancel, { once: true });
        });
        if (signal?.aborted) return null;
        return await Promise.race([
            expired,
            (async () => {
                const result = await open();
                if (done) {
                    stop(result);
                    return null;
                }
                stream = result;
                return inspect(stream);
            })(),
        ]);
    } catch {
        return null;
    } finally {
        done = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', cancel);
        stop(stream);
    }
}

async function frameReady(stream) {
    const video = document.createElement('video');
    video.muted = true;
    video.srcObject = stream;
    try {
        await video.play();
        return video.videoWidth > 0 && video.videoHeight > 0 && video.readyState >= 2;
    } finally {
        video.pause();
        video.srcObject = null;
    }
}

async function checkWindowsCapture({ audioMode, devices = navigator.mediaDevices, frame = frameReady, signal, timeoutMs = 6500 }) {
    const mic = audioMode === 'both' || audioMode === 'mic_only';
    const loopback = audioMode !== 'mic_only';
    const live = t => t?.readyState === 'live';
    const [display, input] = await Promise.all([
        probe(
            () => devices.getDisplayMedia({ video: { frameRate: 1 }, audio: loopback }),
            async stream => {
                const picture = live(stream.getVideoTracks()[0]) && (await frame(stream));
                return { picture, audio: live(stream.getAudioTracks()[0]) };
            },
            signal,
            timeoutMs
        ),
        mic
            ? probe(
                  () => devices.getUserMedia({ audio: true }),
                  s => live(s.getAudioTracks()[0]),
                  signal,
                  timeoutMs
              )
            : probe(
                  () => devices.enumerateDevices(),
                  list => list.some(d => d.kind === 'audioinput'),
                  signal,
                  timeoutMs
              ),
    ]);
    return {
        screen: status(
            display?.picture,
            'Received a screen frame. No image was saved or sent.',
            'No screen frame received. Check the display and try again.'
        ),
        microphone: mic
            ? status(
                  input,
                  'Microphone input opened and was released.',
                  'Check your input device and allow desktop microphone access in Windows privacy settings.'
              )
            : input
              ? { status: 'ok', detail: 'Input device detected. Speaker Only leaves the microphone off.' }
              : { status: 'warning', detail: 'No input device detected. Speaker Only works without a microphone.' },
        'system-audio': loopback
            ? status(
                  display?.audio,
                  'Windows loopback opened a live audio track.',
                  'No system audio track. Select a working Windows playback device and try again.'
              )
            : { status: 'ok', detail: 'Microphone Only is selected. System audio is off.' },
    };
}
module.exports = { checkWindowsCapture };
