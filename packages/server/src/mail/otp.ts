import type { EmailRecord, Environment } from '../types';

const MAX_SCAN_LENGTH = 8000;

/**
 * Trigger phrases that indicate an email likely contains a one-time verification code.
 * Without one of these present, numeric strings (order numbers, years, amounts) are ignored.
 */
const OTP_KEYWORD_PATTERN =
    /验证码|校验码|动态码|安全码|认证码|登录码|登陆码|确认码|一次性密码|动态密码|口令|verification\s+code|verify\s+code|security\s+code|login\s+code|sign[\s-]?in\s+code|passcode|one[\s-]?time\s+(?:password|passcode|code)|auth(?:entication)?\s+code|confirmation\s+code|confirm\s+code|access\s+code|pin\s+code|\b(?:otp|2fa|mfa)\b|two[\s-]?factor|your\s+(?:[\w-]+\s+){0,2}code\s+is|enter\s+(?:this|the)\s+code|use\s+(?:this|the)\s+code/i;

/**
 * Explicit label right before a code (e.g. `验证码：123456`, `Your verification code is: 482 910`).
 * Matches numeric 4-8 digit codes, 3+3 spaced/hyphenated numeric codes, or 6-8 char alphanumeric
 * codes (requiring at least one digit) immediately after a strong label.
 */
const AFTER_KEYWORD_NUMERIC_RE =
    /(?:验证码|校验码|动态码|安全码|认证码|登录码|登陆码|确认码|一次性密码|动态密码|verification\s+code|verify\s+code|security\s+code|login\s+code|sign[\s-]?in\s+code|passcode|one[\s-]?time\s+(?:password|passcode|code)|auth(?:entication)?\s+code|confirmation\s+code|confirm\s+code|access\s+code|pin\s+code|\botp\b|code)\s*(?:is|为|是|如下|below)?\s*[:：#\-—]?\s*(?:is|为|是)?\s*(?:[\r\n]+\s*)?["'“”‘’【[「『(]?(?<![A-Za-z0-9])(\d{3}[-\s]\d{3}|\d{4,8})(?![A-Za-z0-9])/i;

const AFTER_KEYWORD_ALNUM_RE =
    /(?:验证码|校验码|动态码|安全码|认证码|verification\s+code|security\s+code|login\s+code|sign[\s-]?in\s+code|one[\s-]?time\s+code|confirmation\s+code|\botp\b|code\s+is)\s*(?:is|为|是)?\s*[:：]\s*(?:[\r\n]+\s*)?["'“”‘’【[「『(]?(?<![A-Za-z0-9])([A-Z0-9]{6,8})(?![A-Za-z0-9])/;

/** Code placed immediately before the keyword (e.g. `847291 is your verification code`). */
const BEFORE_KEYWORD_RE =
    /(?<![A-Za-z0-9])(\d{3}[-\s]\d{3}|\d{4,8})(?![A-Za-z0-9])\s*(?:is\s+your(?:\s+[\w-]+){0,3}\s+(?:verification|verify|security|login|sign[\s-]?in|one[\s-]?time|auth(?:entication)?|confirmation|access|2fa|otp)?\s*code|是(?:您|你)的(?:[\u4e00-\u9fa5]{0,6})(?:验证码|校验码|动态码|安全码|登录码|确认码)|为(?:您|你)的(?:[\u4e00-\u9fa5]{0,6})(?:验证码|校验码|动态码|安全码))/i;

/** Standalone line containing only a numeric OTP (common in HTML-to-text email layouts). */
const STANDALONE_LINE_RE = /^[ \t]*(\d{3}[-\s]\d{3}|\d{4,8})[ \t]*$/m;

/** Fallback: numeric code in a subject line that already matched an OTP keyword. */
const SUBJECT_CODE_RE = /(?<![A-Za-z0-9])(\d{3}[-\s]\d{3}|\d{4,8})(?![A-Za-z0-9])/;

function stripNoise(text: string): string {
    return text
        .slice(0, MAX_SCAN_LENGTH)
        .replace(/https?:\/\/\S+/gi, ' ')
        .replace(/\b[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}\b/g, ' ');
}

function normalizeCode(raw: string): string {
    // Turn `123-456` or `123 456` into `123456` for single-click / 6-box paste compatibility.
    return /^\d{3}[-\s]\d{3}$/.test(raw) ? raw.replace(/[-\s]/g, '') : raw;
}

function isLikelyYear(code: string): boolean {
    if (!/^\d{4}$/.test(code)) {
        return false;
    }
    const num = Number(code);
    return num >= 1990 && num <= 2039;
}

function hasDigit(value: string): boolean {
    return /\d/.test(value);
}

/**
 * Extract a one-time verification code from an email's subject and plain-text body.
 * Returns `null` when the email does not look like an OTP message or no reliable code is found.
 */
export function extractOtp(subject: string, bodyText: string | null | undefined): string | null {
    const cleanSubject = stripNoise(subject || '');
    const cleanBody = stripNoise(bodyText || '');
    const subjectHasKeyword = OTP_KEYWORD_PATTERN.test(cleanSubject);
    const bodyHasKeyword = OTP_KEYWORD_PATTERN.test(cleanBody);

    if (!subjectHasKeyword && !bodyHasKeyword) {
        return null;
    }

    // 1. Check the subject first — many providers include the code directly in the subject.
    if (subjectHasKeyword) {
        const subAfter = cleanSubject.match(AFTER_KEYWORD_NUMERIC_RE);
        if (subAfter?.[1]) {
            return normalizeCode(subAfter[1]);
        }
        const subBefore = cleanSubject.match(BEFORE_KEYWORD_RE);
        if (subBefore?.[1]) {
            return normalizeCode(subBefore[1]);
        }
        const subLoose = cleanSubject.match(SUBJECT_CODE_RE);
        if (subLoose?.[1]) {
            const candidate = normalizeCode(subLoose[1]);
            if (!isLikelyYear(candidate)) {
                return candidate;
            }
        }
    }

    // 2. Check code immediately before or after a keyword in the body.
    const bodyBefore = cleanBody.match(BEFORE_KEYWORD_RE);
    if (bodyBefore?.[1]) {
        return normalizeCode(bodyBefore[1]);
    }

    const bodyAfter = cleanBody.match(AFTER_KEYWORD_NUMERIC_RE);
    if (bodyAfter?.[1]) {
        return normalizeCode(bodyAfter[1]);
    }

    const bodyAlnum = cleanBody.match(AFTER_KEYWORD_ALNUM_RE);
    if (bodyAlnum?.[1] && hasDigit(bodyAlnum[1])) {
        return bodyAlnum[1];
    }

    // 3. Fallback: standalone code on its own line (common in HTML-rendered OTP cards).
    const lines = cleanBody.split(/\r?\n/);
    for (const line of lines) {
        const match = line.match(STANDALONE_LINE_RE);
        if (match?.[1]) {
            const candidate = normalizeCode(match[1]);
            if (!isLikelyYear(candidate)) {
                return candidate;
            }
        }
    }

    return null;
}

export interface OtpPayload {
    code: string;
    sender: string;
    senderName: string | null;
    subject: string;
    receivedAt: string;
}

/**
 * Push an extracted OTP code to an ntfy topic URL configured in `env.OTP_NTFY_URL`.
 * Only sends `{ code, sender, senderName, subject, receivedAt }` (never the full body).
 */
export async function pushOtpToNtfy(code: string, mail: EmailRecord, env: Environment): Promise<void> {
    const url = env.OTP_NTFY_URL?.trim();
    if (!url) {
        return;
    }
    const payload: OtpPayload = {
        code,
        sender: mail.sender,
        senderName: mail.sender_name,
        subject: mail.subject,
        receivedAt: mail.date,
    };
    const headers: Record<string, string> = {
        'Content-Type': 'text/plain; charset=utf-8',
        Title: `OTP: ${code}`,
        Tags: 'key',
    };
    const token = env.OTP_NTFY_TOKEN?.trim();
    if (token) {
        headers.Authorization = `Bearer ${token}`;
    }
    const response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
    });
    if (!response.ok) {
        const detail = (await response.text().catch(() => '')).slice(0, 200);
        throw new Error(`ntfy push failed (${response.status}): ${detail}`);
    }
}
