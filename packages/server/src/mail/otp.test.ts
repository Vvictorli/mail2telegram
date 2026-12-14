import { extractOtp } from './otp';

function expectOtp(name: string, subject: string, body: string, expected: string | null): void {
    const got = extractOtp(subject, body);
    if (got !== expected) {
        throw new Error(`extractOtp(${name}) = ${JSON.stringify(got)}, expected ${JSON.stringify(expected)}`);
    }
}

function testOtpExtraction() {
    // Chinese OTP patterns
    expectOtp('cn-subject', '【阿里云】登录验证码 482910', '您正在登录账号，5分钟内有效。', '482910');
    expectOtp(
        'cn-body-colon',
        '安全提醒',
        '尊敬的用户，您的验证码：739204，请在10分钟内输入，请勿泄露给他人。',
        '739204',
    );
    expectOtp('cn-body-before', '账号验证', '815920 是您的登录验证码，15分钟内有效。', '815920');
    expectOtp(
        'cn-standalone-line',
        '登录验证',
        '请使用下方动态码完成登录：\n\n  604182  \n\n有效期 5 分钟。',
        '604182',
    );

    // English OTP patterns (GitHub, OpenAI, Google, Apple, Cloudflare, etc.)
    expectOtp(
        'en-subject-before',
        '492817 is your GitHub verification code',
        'Enter this code on GitHub to verify your identity.',
        '492817',
    );
    expectOtp('en-subject-after', 'Your OpenAI code is 884120', 'This code expires in 10 minutes.', '884120');
    expectOtp(
        'en-hyphen-code',
        'Sign-in verification',
        'Use the following verification code to sign in:\n\n519-842\n\nIf you did not request this, ignore it.',
        '519842',
    );
    expectOtp('en-spaced-code', 'Apple ID Security Code', 'Your one-time code is 304 918. Do not share it.', '304918');
    expectOtp(
        'en-alnum-code',
        'Cloudflare Verification',
        'Your verification code: A7K9M2\nThis code is valid for 15 minutes.',
        'A7K9M2',
    );
    expectOtp('en-4digit-pin', 'Your login code', 'Enter the code below to continue:\n\n7419\n', '7419');

    // Negative cases: ordinary emails with numbers / years / URLs must NOT trigger
    expectOtp(
        'neg-invoice',
        'Invoice #849201 from Acme Corp',
        'Thank you for your payment of $129.00 on 2026-12-14. Order ID: 992817.',
        null,
    );
    expectOtp(
        'neg-newsletter',
        'Weekly Digest - Issue 2026',
        'Check out https://example.com/posts/123456 and contact support1234@example.com.',
        null,
    );
    expectOtp(
        'neg-year-in-footer',
        'Security code help center updated',
        'We updated our 2FA documentation.\n\n2026\n\nVisit https://example.com/help/123456',
        null,
    );

    console.log('extractOtp ok: Chinese, English, hyphenated, alphanumeric and negative cases');
}

testOtpExtraction();
