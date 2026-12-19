// Turns transcribed speech into questions for the answering model.
//
// - The other side's speech (system audio) is answered. With the microphone on as well, the user's own
//   speech is context only: it goes along with the next question, labelled, so answers build on what the
//   user already said. With only the microphone on, everything it hears is answered.
// - Pieces of one question are joined: nothing is answered while the other side is still talking or still
//   being transcribed, or while an earlier answer is on its way. Questions heard meanwhile go together, once.
// - Filler ("okay", "thanks", "mm-hmm") and Whisper's transcriptions of noise are not answered.

// A short remark made only of these words is filler, not a question
const FILLER_WORDS = new Set([
    'ah',
    'all',
    'alright',
    'awesome',
    'bye',
    'cool',
    'correct',
    'exactly',
    'fine',
    'good',
    'got',
    'great',
    'hello',
    'hey',
    'hi',
    'hm',
    'hmm',
    'huh',
    'i',
    'interesting',
    'it',
    'makes',
    'mhm',
    'mm',
    'mmhmm',
    'nice',
    'no',
    'nope',
    'oh',
    'ok',
    'okay',
    'perfect',
    'right',
    'see',
    'sense',
    'so',
    'sounds',
    'sure',
    'thank',
    'thanks',
    'true',
    'uh',
    'uhhuh',
    'um',
    'well',
    'wow',
    'yeah',
    'yep',
    'yes',
    'you',
]);
const MAX_FILLER_WORDS = 4;

// What Whisper tends to write for silence, music or noise
const NOISE_PATTERNS = [/^(thanks|thank you)( (so|very) much)? for watching/, /^please subscribe/, /^subtitles by/, /amara\.org/];

// Explains the "Them:" / "Me:" labels to the model when both sides are heard
const SPEAKER_NOTE =
    'The transcript labels who is speaking. Lines starting "Them:" are the other person; lines starting "Me:" are the user you are helping. ' +
    'Help the user respond to what Them said, building on what Me has already said.';

function speechWords(text) {
    return (
        String(text)
            .toLowerCase()
            // "[BLANK_AUDIO]", "(music)", "*laughs*"
            .replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*/g, ' ')
            .match(/[a-z0-9']+/g) || []
    );
}

function isNoise(text) {
    const words = speechWords(text);
    if (words.length === 0) return true;
    const plain = words.join(' ');
    return NOISE_PATTERNS.some(pattern => pattern.test(plain));
}

function isFiller(text) {
    const words = speechWords(text).map(word => word.replace(/'/g, ''));
    return words.length > 0 && words.length <= MAX_FILLER_WORDS && words.every(word => FILLER_WORDS.has(word));
}

// Which audio source asks the questions, and whether both sides are heard (then lines are labelled)
function speakerSetup(audioMode) {
    if (audioMode === 'mic_only') return { askers: ['mic'], bothSides: false };
    return { askers: ['system'], bothSides: audioMode === 'both' };
}

class TurnAssembler {
    constructor({
        audioMode,
        onQuestion, // ({ prompt, heard }): prompt goes to the model, heard is what the other side said
        isBusy = () => false, // an answer is still on its way
        isTalking = () => false, // (sources): one of them is still speaking or being transcribed
        checkMs = 300,
        maxWaitMs = 8000, // a question is answered after this long even if they keep talking
        maxContextChars = 1500, // the user's own words kept while nobody asks anything
        now = Date.now,
        setTimer = setTimeout,
        clearTimer = clearTimeout,
    }) {
        const { askers, bothSides } = speakerSetup(audioMode);
        this.askers = new Set(askers);
        this.bothSides = bothSides;
        this.onQuestion = onQuestion;
        this.isBusy = isBusy;
        this.isTalking = isTalking;
        this.checkMs = checkMs;
        this.maxWaitMs = maxWaitMs;
        this.maxContextChars = maxContextChars;
        this.now = now;
        this.setTimer = setTimer;
        this.clearTimer = clearTimer;
        this.parts = []; // { source, text } in the order they were transcribed
        this.askedSince = null; // when the other side's oldest unanswered words arrived
        this.timer = null;
        this.closed = false;
    }

    // A transcribed piece of speech. Empty text still triggers a check: a held question may now be complete.
    add(source, text) {
        if (this.closed) return;
        const clean = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '';
        if (clean && !isNoise(clean)) {
            this.parts.push({ source, text: clean });
            if (this.askers.has(source) && this.askedSince === null) this.askedSince = this.now();
        }
        this.schedule(0);
    }

    schedule(delay = this.checkMs) {
        if (this.closed) return;
        if (this.timer) this.clearTimer(this.timer);
        this.timer = this.setTimer(() => {
            this.timer = null;
            this.check();
        }, delay);
    }

    check() {
        if (this.closed) return;
        const asked = this.parts.filter(part => this.askers.has(part.source));
        if (asked.length === 0) {
            this.trimContext();
            return;
        }

        const waitedTooLong = this.now() - this.askedSince >= this.maxWaitMs;
        if (this.isBusy() || (!waitedTooLong && this.isTalking([...this.askers]))) {
            this.schedule();
            return;
        }

        const heard = asked.map(part => part.text).join(' ');
        if (isFiller(heard)) {
            // Nothing to answer; the user's own words stay as context for the next question
            this.parts = this.parts.filter(part => !this.askers.has(part.source));
            this.askedSince = null;
            this.trimContext();
            return;
        }

        const parts = this.parts;
        this.parts = [];
        this.askedSince = null;
        this.onQuestion({ prompt: this.compose(parts, heard), heard });
    }

    compose(parts, heard) {
        if (!this.bothSides) return heard;
        const lines = [];
        for (const part of parts) {
            const speaker = this.askers.has(part.source) ? 'Them' : 'Me';
            const last = lines[lines.length - 1];
            if (last && last.speaker === speaker) last.text += ` ${part.text}`;
            else lines.push({ speaker, text: part.text });
        }
        return lines.map(line => `${line.speaker}: ${line.text}`).join('\n');
    }

    trimContext() {
        let total = this.parts.reduce((sum, part) => sum + part.text.length, 0);
        while (total > this.maxContextChars && this.parts.length > 1) {
            total -= this.parts.shift().text.length;
        }
    }

    close() {
        this.closed = true;
        if (this.timer) this.clearTimer(this.timer);
        this.timer = null;
        this.parts = [];
    }
}

module.exports = { SPEAKER_NOTE, TurnAssembler, isFiller, isNoise, speakerSetup };
