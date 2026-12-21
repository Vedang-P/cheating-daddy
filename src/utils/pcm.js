// Deliver fixed-size PCM chunks even when the system recorder splits a sample
// between writes. The consumer must finish reading each chunk synchronously.
function createChunkReader(size, consume) {
    const pending = Buffer.allocUnsafe(size);
    let used = 0;
    return data => {
        for (let offset = 0; offset < data.length;) {
            if (!used && data.length - offset >= size) {
                consume(data.subarray(offset, offset + size));
                offset += size;
                continue;
            }
            const count = Math.min(size - used, data.length - offset);
            data.copy(pending, used, offset, offset + count);
            used += count;
            offset += count;
            if (used === size) {
                consume(pending);
                used = 0;
            }
        }
    };
}

// At 24 kHz, every three input samples yield two 16 kHz samples. Preserve
// incomplete groups so stream boundaries never change interpolation phase.
function resample24kTo16k(state, input) {
    const bytes = state.resampleRemainder.length ? Buffer.concat([state.resampleRemainder, input]) : input;
    const end = bytes.length - (bytes.length % 6);
    state.resampleRemainder = bytes.length === end ? Buffer.alloc(0) : Buffer.from(bytes.subarray(end));
    const output = Buffer.allocUnsafe((end / 6) * 4);
    for (let i = 0, j = 0; i < end; i += 6, j += 4) {
        output.writeInt16LE(bytes.readInt16LE(i), j);
        output.writeInt16LE(Math.round((bytes.readInt16LE(i + 2) + bytes.readInt16LE(i + 4)) / 2), j + 2);
    }
    return output;
}

// Both capture paths supply 100 ms frames. Keep the first frame while
// confirming speech, then allow a full second of quiet before transcription.
function detectSpeech(state, frame, voiced) {
    if (!state.isSpeaking) {
        if (!voiced || !state.firstVoice) {
            state.firstVoice = voiced ? frame : null;
            return;
        }
        state.isSpeaking = true;
        state.speechBuffers = [state.firstVoice];
        state.speechBytes = state.firstVoice.length;
        state.firstVoice = null;
        state.silenceFrameCount = 0;
    }
    state.silenceFrameCount = voiced ? 0 : state.silenceFrameCount + 1;
    if (state.silenceFrameCount >= 10) return 'end';
    state.speechBuffers.push(frame);
    state.speechBytes += frame.length;
}

module.exports = { createChunkReader, resample24kTo16k, detectSpeech };
