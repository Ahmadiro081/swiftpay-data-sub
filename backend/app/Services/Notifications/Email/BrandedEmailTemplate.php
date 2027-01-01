<?php

namespace App\Services\Notifications\Email;

use App\Services\Operations\PlatformSettingsService;

class BrandedEmailTemplate
{
    private const DEFAULT_PUBLIC_ORIGIN = 'https://swiftpaydatasub.com.ng';

    public static function frontendOrigin(): string
    {
        $configured = trim((string) config('app.frontend_url', self::DEFAULT_PUBLIC_ORIGIN));
        if (
            $configured === ''
            || preg_match('/^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/|$)/i', $configured) === 1
        ) {
            return self::DEFAULT_PUBLIC_ORIGIN;
        }

        return rtrim($configured, '/');
    }

    public static function supportContacts(): array
    {
        $supportEmail = 'support@swiftpaydatasub.com.ng';
        try {
            $settings = app(PlatformSettingsService::class)->get();
            if (! empty($settings['support_email']) && is_string($settings['support_email'])) {
                $supportEmail = trim($settings['support_email']);
            }
        } catch (\Throwable) {
            // Fall back to default official support email if settings store is unavailable.
        }

        $whatsapp = trim((string) config('services.email_notifications.support_whatsapp', '08111335568'));
        if ($whatsapp === '') {
            $whatsapp = '08111335568';
        }
        $digits = preg_replace('/\D+/', '', $whatsapp) ?: '2348111335568';
        if (str_starts_with($digits, '0')) {
            $digits = '234' . substr($digits, 1);
        }

        return [
            'email' => $supportEmail,
            'whatsappDisplay' => $whatsapp,
            'whatsappUrl' => 'https://wa.me/' . $digits,
            'privacyUrl' => self::frontendOrigin() . '/privacy-policy',
        ];
    }

    public static function logoUrl(): string
    {
        $configured = trim((string) config('services.email_notifications.logo_url', ''));
        if ($configured !== '' && preg_match('/^https:\/\//i', $configured) === 1) {
            return $configured;
        }

        return self::frontendOrigin() . '/images/swiftpay-email-logo.png';
    }

    /**
     * Render a SWIFTPAY DATA SUB HTML email.
     *
     * @param  array{
     *     heading: string,
     *     preheader?: ?string,
     *     greeting?: ?string,
     *     paragraphs: list<string>,
     *     details?: list<array{label: string, value: string}>,
     *     bullets?: list<array{title: string, body: string}>,
     *     otpCode?: ?string,
     *     otpNote?: ?string,
     *     ctaLabel?: ?string,
     *     ctaUrl?: ?string,
     *     footnote?: ?string,
     *     signOff?: ?string
     * }  $options
     */
    public static function render(array $options): string
    {
        $paragraphs = [];
        foreach ($options['paragraphs'] as $paragraph) {
            $clean = trim((string) $paragraph);
            if ($clean !== '') {
                $paragraphs[] = $clean;
            }
        }

        $details = [];
        foreach ($options['details'] ?? [] as $row) {
            $label = trim((string) ($row['label'] ?? ''));
            $value = trim((string) ($row['value'] ?? ''));
            if ($label !== '' && $value !== '') {
                $details[] = ['label' => $label, 'value' => $value];
            }
        }

        $bullets = [];
        foreach ($options['bullets'] ?? [] as $item) {
            $title = trim((string) ($item['title'] ?? ''));
            $body = trim((string) ($item['body'] ?? ''));
            if ($title !== '' && $body !== '') {
                $bullets[] = ['title' => $title, 'body' => $body];
            }
        }

        $preheader = isset($options['preheader']) && trim((string) $options['preheader']) !== ''
            ? trim((string) $options['preheader'])
            : null;
        $greeting = isset($options['greeting']) && trim((string) $options['greeting']) !== ''
            ? trim((string) $options['greeting'])
            : null;
        $otpCode = isset($options['otpCode']) && trim((string) $options['otpCode']) !== ''
            ? trim((string) $options['otpCode'])
            : null;
        $otpNote = isset($options['otpNote']) && trim((string) $options['otpNote']) !== ''
            ? trim((string) $options['otpNote'])
            : null;
        $ctaLabel = isset($options['ctaLabel']) && trim((string) $options['ctaLabel']) !== ''
            ? trim((string) $options['ctaLabel'])
            : null;
        $ctaUrl = isset($options['ctaUrl']) && trim((string) $options['ctaUrl']) !== ''
            ? trim((string) $options['ctaUrl'])
            : null;
        $footnote = isset($options['footnote']) && trim((string) $options['footnote']) !== ''
            ? trim((string) $options['footnote'])
            : null;
        $signOff = isset($options['signOff']) && trim((string) $options['signOff']) !== ''
            ? trim((string) $options['signOff'])
            : null;

        $contacts = self::supportContacts();

        return view('emails.branded', [
            'logoUrl' => self::logoUrl(),
            'supportEmail' => $contacts['email'],
            'supportWhatsappDisplay' => $contacts['whatsappDisplay'],
            'supportWhatsappUrl' => $contacts['whatsappUrl'],
            'privacyUrl' => $contacts['privacyUrl'],
            'heading' => (string) $options['heading'],
            'preheader' => $preheader,
            'greeting' => $greeting,
            'paragraphs' => $paragraphs,
            'details' => $details,
            'bullets' => $bullets,
            'otpCode' => $otpCode,
            'otpNote' => $otpNote,
            'ctaLabel' => $ctaLabel,
            'ctaUrl' => $ctaUrl,
            'footnote' => $footnote,
            'signOff' => $signOff,
        ])->render();
    }

    public static function wrapPlainText(string $subject, string $textBody): string
    {
        $cleanHeading = trim(str_replace('SWIFTPAY DATA SUB —', '', $subject));
        if ($cleanHeading === '') {
            $cleanHeading = 'Account Notification';
        }

        return self::render([
            'heading' => $cleanHeading,
            'preheader' => $cleanHeading,
            'paragraphs' => [$textBody],
            'footnote' => 'Never share your password, PIN, or OTP with anyone.',
        ]);
    }
}
