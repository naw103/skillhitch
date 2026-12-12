/**
 * The clarity score: fixed rules over a prompt's text, so the same prompt always scores the same.
 *
 * The hosted service scores prompts with the same rules. test/fixtures/clarity.json is checked against both, so a
 * change to a rule has to change the fixture too.
 */

const VARIABLE = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;
const TASK =
    /\b(add|analy[sz]e|answer|ask|audit|brainstorm|build|check|classify|compare|convert|create|critique|debug|describe|design|draft|edit|evaluate|explain|extract|find|fix|generate|identify|implement|improve|list|make|migrate|optimi[sz]e|outline|plan|produce|propose|rank|refactor|rename|research|review|rewrite|score|suggest|summari[sz]e|test|translate|turn|update|write)\b/i;
const FORMAT =
    /(\b(table|bullets?|bulleted|numbered|json|yaml|csv|markdown|sections?|headings?|columns?|outline|diagram|format|one-sentence|imperative|subject line)\b|\bfor each\b|\bstart with\b|\bend with\b|\breturn only\b|\b(steps?|parts?|names?) ?:|\b[a-z ]+, [a-z ]+, (and )?[a-z ]+\.)/i;
const SCOPE =
    /(\b(skip|avoid|exclude|ignore|unless|except|without|instead of|limit)\b|\bonly\b|\b(do not|don't|don’t|never|must not)\b|\b(keep|leave)\b.{0,60}\b(unchanged|inside|under|as is|intact)\b|\bbefore (editing|writing|changing)\b|\bwait for\b)/i;
const VERIFY =
    /(\b(verify|validate|confirm|prove|how to test|run the tests|double-check|cite)\b|\bif (nothing|none|you are unsure|unsure|unclear|needed)\b|\b(unsure|uncertain|assumptions?)\b|\bso that\b|\bdone when\b|\bsuccess\b|\bsay so\b|\bwhy (it|the)\b|\broot cause\b|\bexpected\b)/i;
const LENGTH =
    /(\b(under|at most|max(imum)?|up to|no more than|within|fewer than|about) \d+|\b\d+(-\d+)? (words?|sentences?|bullets?|lines?|items?|questions?|examples?|steps?|paragraphs?|sources?|strings?|chars?|characters?)\b|\b(one|two|three|four|five) (words?|sentences?|bullets?|lines?|paragraphs?|parts?)\b|\b(brief|concise|short|one-sentence)\b)/i;
const EXAMPLE =
    /(\bfor example\b|\be\.g\.|\bexamples?\b|\bsuch as\b|\bsample\b|\blike this\b)/i;
const VAGUE =
    /\b(fix (the|this|that|my) (bug|issue|problem|error|code)|make (it|this|that) (better|good|nice|work|faster|cleaner)|improve (it|this|that)|clean (it|this) up|do (it|this|that)|help me( with)?( this| that)?|the (thing|stuff)|something|whatever|etc\.?)\b/i;
const DEBUGGING =
    /\b(bug|error|broken|crash(es|ing)?|failing|fix)\b/i;

/** The variable names in a prompt, in the order they first appear. */
export function variables(text) {
    return [...new Set([...text.matchAll(VARIABLE)].map((match) => match[1]))];
}

/** Replace every {{name}} that has a value. The rest stay as they are, so nothing goes missing silently. */
export function fill(text, values) {
    return text.replace(VARIABLE, (whole, name) => (Object.hasOwn(values, name) && values[name] ? values[name] : whole));
}

export function assess(text) {
    const signals = read(text);
    const score = scoreOf(signals);
    const rewrite = score < 75 ? rewriteOf(signals, text) : null;
    const rewriteScore = rewrite === null ? null : scoreOf(read(rewrite));
    const better = rewriteScore !== null && rewriteScore >= score + 8;

    return {
        score,
        checks: checksOf(signals),
        questions: questionsOf(signals),
        rewrite: better ? rewrite : null,
        rewrite_score: better ? rewriteScore : null,
    };
}

function read(text) {
    const words = text.split(/\s+/).filter(Boolean).length;
    const task = TASK.test(text);
    // A long prompt that says "something" once has usually explained itself elsewhere.
    const vague = words < 25 && VAGUE.test(text);

    return {
        words,
        task,
        vague,
        clearTask: task && words >= 8 && !vague,
        hasVariables: variables(text).length > 0,
        format: FORMAT.test(text),
        scope: SCOPE.test(text),
        verify: VERIFY.test(text),
        length: LENGTH.test(text),
        example: EXAMPLE.test(text),
        debugging: DEBUGGING.test(text),
    };
}

function scoreOf(signals) {
    if (signals.words === 0) return 0;

    let score = 20;

    score += signals.clearTask ? 22 : signals.task ? 10 : 0;
    score += signals.words <= 5 ? 0 : signals.words <= 11 ? 4 : signals.words <= 19 ? 8 : 12;
    score += signals.format ? 14 : 0;
    score += signals.scope ? 10 : 0;
    score += signals.verify ? 10 : 0;
    score += signals.length ? 5 : 0;
    score += signals.example ? 4 : 0;
    score += signals.hasVariables ? 3 : 0;
    score -= signals.vague ? 8 : 0;

    return Math.min(100, Math.max(5, score));
}

function checksOf(signals) {
    const checks = [];
    const add = (level, label, note) => checks.push({ level, label, note });

    if (signals.clearTask) add('ok', 'Clear task', 'Says what to do in specific terms.');
    else if (signals.vague && signals.debugging) add('bad', 'Which bug?', 'No error message, symptom, or expected behaviour.');
    else if (signals.task) add('warn', 'Task is thin', 'Say more about what you want done and to what.');
    else add('bad', 'Task unclear', 'Say what you want done and what “done” looks like.');

    if (signals.format) add('ok', 'Output format defined', 'Says how the answer should be laid out.');
    else add('warn', 'Output format missing', 'Name the sections, columns or shape you want back.');

    if (signals.scope) add('ok', 'Scope boundary', 'Says what to leave out or leave alone.');
    else add('warn', 'Scope unclear', 'Nothing says what is off limits.');

    if (signals.verify) add('ok', 'Success criteria', 'Covers how to check the result, or what to do when unsure.');
    else if (signals.words < 12) add('bad', 'No success criteria', 'Nothing says how to confirm the result.');
    else add('warn', 'No success criteria', 'Say how to confirm the result, or to flag doubt.');

    if (signals.length) add('ok', 'Length limit', 'The size of the answer is bounded.');
    else if (signals.words >= 12) add('warn', 'Length unbounded', 'Say how long the answer, or each part, should be.');

    if (signals.example) add('ok', 'Example included', 'An example or a request for one anchors the answer.');
    else if (signals.words >= 30) add('warn', 'No example', 'One sample of a good answer calibrates the rest.');

    return checks;
}

function questionsOf(signals) {
    const questions = [];

    if (!signals.clearTask && signals.debugging) {
        questions.push('Which error? Paste the message or describe the symptom.', 'What should happen instead?');
    } else if (!signals.clearTask) {
        questions.push('What exactly should be produced, and for whom?', 'What context does the model need that it cannot guess?');
    }
    if (!signals.format) questions.push('How should the answer be laid out?');
    if (!signals.scope) questions.push('What should it leave out, or leave alone?');
    if (!signals.verify) questions.push('How will you know the result is right?');

    return questions.slice(0, 3);
}

function rewriteOf(signals, text) {
    const base = text.trim();

    if (!base || (signals.format && signals.scope && signals.verify)) return null;

    let rewrite = base;

    if (!/[.!?:}]$/.test(rewrite) || (signals.words < 12 && !rewrite.endsWith('.'))) rewrite += '.';

    if (!signals.clearTask) {
        rewrite += signals.debugging
            ? '\n\nSymptom: {{symptom}}\nExpected: {{expected}}\n\nFind the root cause before editing.'
            : '\n\nContext: {{context}}\nGoal: {{goal}}';
    }
    // A bug fix is a change to the code, not an answer with a layout.
    if (!signals.format && !signals.debugging) rewrite += '\n\nFormat: {{format}}';
    if (!signals.scope) rewrite += '\n\nKeep to this request only. Do not change or add anything else without saying why.';
    if (!signals.verify) {
        rewrite += '\n\nFinish by stating how to verify the result, and flag anything you are unsure about.';
    }

    return rewrite;
}
