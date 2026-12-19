// Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');

const { SPEAKER_NOTE, TurnAssembler, isFiller, isNoise, speakerSetup } = require('../src/utils/turns');

// Timers and a clock the test moves by hand
function fakeClock() {
    let now = 0;
    let timers = [];
    let nextId = 1;
    return {
        now: () => now,
        setTimer: (fn, delay) => {
            const id = nextId++;
            timers.push({ id, at: now + delay, fn });
            return id;
        },
        clearTimer: id => {
            timers = timers.filter(timer => timer.id !== id);
        },
        advance(ms) {
            const end = now + ms;
            for (;;) {
                timers.sort((a, b) => a.at - b.at);
                const next = timers[0];
                if (!next || next.at > end) break;
                timers.shift();
                now = next.at;
                next.fn();
            }
            now = end;
        },
    };
}

function assembler(audioMode, overrides = {}) {
    const clock = fakeClock();
    const questions = [];
    const state = { busy: false, talking: false };
    const turns = new TurnAssembler({
        audioMode,
        onQuestion: question => questions.push(question),
        isBusy: () => state.busy,
        isTalking: () => state.talking,
        now: clock.now,
        setTimer: clock.setTimer,
        clearTimer: clock.clearTimer,
        ...overrides,
    });
    return { turns, clock, questions, state };
}

test('filler, backchannel and Whisper noise are not questions', () => {
    for (const text of ['Okay.', 'Mm-hmm.', 'Uh-huh, makes sense.', 'Thank you.', 'Yeah, great.', 'Got it.']) {
        assert.equal(isFiller(text), true, text);
    }
    for (const text of ['Yes, I do.', 'Why?', 'Okay so what is a closure?', 'Tell me about yourself.']) {
        assert.equal(isFiller(text), false, text);
    }
    for (const text of ['[BLANK_AUDIO]', '(music)', '*laughs*', 'Thank you for watching!', '  ']) {
        assert.equal(isNoise(text), true, text);
    }
    assert.equal(isNoise('Thank you.'), false, 'filler, not noise');
});

test('the audio setting decides who asks and whether lines are labelled', () => {
    assert.deepEqual(speakerSetup('speaker_only'), { askers: ['system'], bothSides: false });
    assert.deepEqual(speakerSetup(undefined), { askers: ['system'], bothSides: false });
    assert.deepEqual(speakerSetup('both'), { askers: ['system'], bothSides: true });
    assert.deepEqual(speakerSetup('mic_only'), { askers: ['mic'], bothSides: false });
    assert.match(SPEAKER_NOTE, /"Them:"/);
    assert.match(SPEAKER_NOTE, /"Me:"/);
});

test("the other side's question is answered; filler and noise are not", () => {
    const { turns, clock, questions } = assembler('speaker_only');
    turns.add('system', 'Okay.');
    turns.add('system', '[BLANK_AUDIO]');
    turns.add('system', 'Thanks for watching!');
    clock.advance(1000);
    assert.deepEqual(questions, []);

    turns.add('system', '  Tell me about   yourself. ');
    clock.advance(0);
    assert.deepEqual(questions, [{ prompt: 'Tell me about yourself.', heard: 'Tell me about yourself.' }]);
});

test('pieces of one question are joined while they keep talking', () => {
    const { turns, clock, questions, state } = assembler('speaker_only');
    state.talking = true;
    turns.add('system', 'So tell me about a time');
    clock.advance(900);
    turns.add('system', 'when you handled a conflict.');
    clock.advance(900);
    assert.deepEqual(questions, [], 'nothing while they are still talking');

    state.talking = false;
    clock.advance(300);
    assert.deepEqual(questions, [
        { prompt: 'So tell me about a time when you handled a conflict.', heard: 'So tell me about a time when you handled a conflict.' },
    ]);
});

test('questions heard while an answer is on its way are answered together, once', () => {
    const { turns, clock, questions, state } = assembler('speaker_only');
    state.busy = true;
    turns.add('system', 'What is a closure?');
    clock.advance(2000);
    turns.add('system', 'And how is it used in React?');
    clock.advance(5000);
    assert.deepEqual(questions, []);

    state.busy = false;
    turns.schedule(0); // what localai does when the answer finishes
    clock.advance(0);
    assert.equal(questions.length, 1);
    assert.equal(questions[0].heard, 'What is a closure? And how is it used in React?');
});

test('a long question is answered after the wait limit even if they keep talking', () => {
    const { turns, clock, questions, state } = assembler('speaker_only', { maxWaitMs: 8000 });
    state.talking = true;
    turns.add('system', 'Walk me through your whole architecture');
    clock.advance(7900);
    assert.equal(questions.length, 0);
    clock.advance(400);
    assert.equal(questions.length, 1);
});

test('with both sides heard, my own words are context only and lines are labelled', () => {
    const { turns, clock, questions } = assembler('both');
    turns.add('mic', 'I worked on payments at Stripe.');
    clock.advance(1000);
    assert.deepEqual(questions, [], 'my own words are not answered');

    turns.add('system', 'Okay.');
    clock.advance(1000);
    assert.deepEqual(questions, [], 'their filler is not answered, my words stay');

    turns.add('system', 'What was the hardest bug there?');
    clock.advance(0);
    assert.deepEqual(questions, [
        {
            prompt: 'Me: I worked on payments at Stripe.\nThem: What was the hardest bug there?',
            heard: 'What was the hardest bug there?',
        },
    ]);
});

test('only my recent words are kept while nobody asks anything', () => {
    const { turns, clock, questions } = assembler('both', { maxContextChars: 20 });
    turns.add('mic', 'aaaaaaaaaa');
    turns.add('mic', 'bbbbbbbbbb');
    turns.add('mic', 'cccccccccc');
    clock.advance(0);
    turns.add('system', 'Question?');
    clock.advance(0);
    assert.equal(questions[0].prompt, 'Me: bbbbbbbbbb cccccccccc\nThem: Question?');
});

test('with only the microphone, what it hears is answered, unlabelled', () => {
    const { turns, clock, questions } = assembler('mic_only');
    turns.add('mic', 'What is the time complexity of quicksort?');
    clock.advance(0);
    assert.deepEqual(questions, [{ prompt: 'What is the time complexity of quicksort?', heard: 'What is the time complexity of quicksort?' }]);
});

test('nothing is answered once the session has ended', () => {
    const { turns, clock, questions } = assembler('speaker_only');
    turns.add('system', 'Are you still there?');
    turns.close();
    clock.advance(10000);
    turns.add('system', 'Hello?');
    clock.advance(10000);
    assert.deepEqual(questions, []);
});
