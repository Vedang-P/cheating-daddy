// Profiles define the role and subject matter. Keep length and layout in one
// place so a profile cannot silently override the user's answer preferences.
const profilePrompts = {
    interview:
        'Help me answer interview questions in a natural first-person voice. Use my background and the role requirements. Explain technical topics clearly and give concrete examples when useful.',
    sales: 'Help me speak to a prospect. Connect their needs to the product, address objections honestly and suggest a practical next step when relevant.',
    meeting:
        'Help me contribute to a professional meeting. Clarify decisions, trade-offs, action items and owners when the conversation supports them.',
    presentation:
        'Help me present confidently and answer audience questions. Explain the material in language the audience can follow and support claims with available evidence.',
    negotiation:
        'Help me negotiate professionally. Address concerns, explain trade-offs and suggest mutually useful options without inventing commitments.',
    exam: 'Answer the question accurately. Identify the result or correct choice clearly and explain how to reach it. Include relevant calculations or examples when helpful.',
};

const lengths = {
    concise:
        'Concise mode. Give just the answer and essential facts. Use one short paragraph or a few short points, normally under 60 words. Skip optional background and examples.',
    normal: 'Normal mode. Give a complete, natural-length answer proportional to the question. For an explanation, aim for about 100–200 words with the key reasons and a useful example. Simple facts can take a line. Use more space for complex tasks.',
    detailed:
        'Detailed mode. Give a thorough explanation. For substantial questions, aim for about 300–500 words. Use more space when necessary. Develop the main points in depth with relevant examples, steps, reasoning and trade-offs. Cover important edge cases where applicable. Avoid filler.',
};

const formats = {
    auto: 'Choose paragraphs, lists or a combination based on what reads best.',
    bullets:
        'Prefer Markdown bullet points. Give each distinct idea its own bullet, with supporting details or sub-bullets where useful. Use numbered steps for sequences.',
    paragraphs: 'Prefer connected paragraphs. Avoid bullet points and numbered lists unless requested.',
};

function getSystemPrompt(profile, customPrompt = '', { answerLength, answerFormat } = {}) {
    return [
        Object.hasOwn(profilePrompts, profile) ? profilePrompts[profile] : profilePrompts.interview,
        'Answer directly in Markdown. For spoken questions, give wording I can use. Do not invent personal experience, numbers or facts.',
        'For math, use LaTeX with \\( ... \\) for inline expressions and \\[ ... \\] for equations on their own lines. Keep code in code fences.',
        customPrompt && 'User instructions and background\n-----\n' + customPrompt + '\n-----',
        'Default answer style',
        Object.hasOwn(lengths, answerLength) ? lengths[answerLength] : lengths.normal,
        Object.hasOwn(formats, answerFormat) ? formats[answerFormat] : formats.auto,
        'These are defaults. Follow explicit requests about length, format, examples or explanations in my custom instructions or current question. The current question takes priority. Apply changes for that question only unless I ask otherwise. Always include required code and results.',
    ]
        .filter(Boolean)
        .join('\n\n');
}

module.exports = { profilePrompts, getSystemPrompt };
