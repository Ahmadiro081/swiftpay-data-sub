<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="X-UA-Compatible" content="IE=edge">
  <meta name="color-scheme" content="light">
  <meta name="supported-color-schemes" content="light">
  <title>{{ $heading ?? 'Notification' }}</title>
  <style>
    :root {
      color-scheme: light only;
      supported-color-schemes: light;
    }
    @media only screen and (max-width: 600px) {
      .email-wrapper {
        padding: 16px 8px !important;
      }
      .email-card {
        border-radius: 16px !important;
      }
      .email-header,
      .email-body,
      .email-footer {
        padding: 24px !important;
      }
      .email-heading {
        font-size: 20px !important;
      }
      .email-otp-code {
        font-size: 26px !important;
        letter-spacing: 4px !important;
      }
    }
  </style>
</head>
<body bgcolor="#F8FAFC" style="margin:0;padding:0;background-color:#F8FAFC;font-family:-apple-system,Inter,Arial,sans-serif;color:#111827;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;">
  @if (! empty($preheader))
    <div style="display:none;font-size:1px;line-height:1px;max-height:0px;max-width:0px;opacity:0;overflow:hidden;mso-hide:all;">
      {{ $preheader }}
    </div>
  @endif

  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#F8FAFC" class="email-wrapper" style="background-color:#F8FAFC;padding:32px 12px;">
    <tr>
      <td align="center" bgcolor="#F8FAFC" style="background-color:#F8FAFC;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#FFFFFF" class="email-card" style="max-width:600px;background-color:#FFFFFF;border:1px solid #E5E7EB;border-radius:16px;overflow:hidden;">
          <!-- Header: Small logo/wordmark left only -->
          <tr>
            <td bgcolor="#FFFFFF" class="email-header" style="background-color:#FFFFFF;padding:24px 32px 16px;border-bottom:1px solid #E5E7EB;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td align="left" valign="middle" bgcolor="#FFFFFF" style="background-color:#FFFFFF;">
                    <table role="presentation" cellspacing="0" cellpadding="0" border="0">
                      <tr>
                        @if (! empty($logoUrl))
                          <td valign="middle" style="padding-right:10px;">
                            <img src="{{ $logoUrl }}" width="24" height="24" alt="SWIFTPAY DATA SUB" style="display:block;width:24px;height:24px;border-radius:6px;" />
                          </td>
                        @endif
                        <td valign="middle">
                          <span style="font-size:20px;line-height:1.2;font-weight:700;color:#0B1F4A;letter-spacing:-0.01em;">
                            SWIFTPAY DATA SUB
                          </span>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Content -->
          <tr>
            <td bgcolor="#FFFFFF" class="email-body" style="padding:28px 32px;background-color:#FFFFFF;color:#111827;">
              <h1 class="email-heading" style="margin:0 0 18px;font-size:22px;line-height:1.3;color:#0B1F4A;font-weight:700;">
                {{ $heading ?? 'Account Notification' }}
              </h1>
              @yield('content')
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td bgcolor="#F6F8FF" class="email-footer" style="background-color:#F6F8FF;padding:20px 32px;border-top:1px solid #E2E8F0;color:#64748B;">
              <p style="margin:0;font-size:12px;font-weight:700;color:#071633;">
                SWIFTPAY DATA SUB
              </p>
              <p style="margin:6px 0 0;font-size:12px;line-height:1.5;color:#64748B;">
                Support:
                <a href="mailto:{{ $supportEmail ?? 'support@swiftpaydatasub.com.ng' }}" style="color:#0B3CFF;text-decoration:none;">{{ $supportEmail ?? 'support@swiftpaydatasub.com.ng' }}</a>
                &middot; WhatsApp:
                <a href="{{ $supportWhatsappUrl ?? 'https://wa.me/2348146557980' }}" style="color:#0B3CFF;text-decoration:none;">{{ $supportWhatsappDisplay ?? '08146557980' }}</a>
                &middot;
                <a href="{{ $privacyUrl ?? 'https://swiftpaydatasub.com.ng/privacy-policy' }}" style="color:#0B3CFF;text-decoration:none;">Privacy Policy</a>
              </p>
              <p style="margin:8px 0 0;font-size:11px;line-height:1.5;color:#64748B;">
                You received this email because you have an account on SWIFTPAY DATA SUB.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
