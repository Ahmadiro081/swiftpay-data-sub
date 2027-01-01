@extends('emails.layouts.danmusa')

@section('content')
  @if (! empty($greeting))
    <p style="margin:0 0 14px;font-size:15px;line-height:1.6;font-weight:600;color:#111827;">
      {{ $greeting }}
    </p>
  @endif

  @foreach ($paragraphs as $paragraph)
    <p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#111827;">
      {!! nl2br(e($paragraph)) !!}
    </p>
  @endforeach

  @if (! empty($details))
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#F8FAFC" style="margin:18px 0;background-color:#F8FAFC;border:1px solid #E5E7EB;border-radius:12px;overflow:hidden;">
      @foreach ($details as $row)
        <tr>
          <td bgcolor="#F8FAFC" style="padding:10px 14px;font-size:13px;line-height:1.5;color:#6B7280;border-bottom:1px solid #E5E7EB;background-color:#F8FAFC;width:42%;">
            {{ $row['label'] }}
          </td>
          <td align="right" bgcolor="#F8FAFC" style="padding:10px 14px;font-size:13px;line-height:1.5;font-weight:600;color:#111827;border-bottom:1px solid #E5E7EB;background-color:#F8FAFC;font-variant-numeric:tabular-nums;">
            {{ $row['value'] }}
          </td>
        </tr>
      @endforeach
    </table>
  @endif

  @if (! empty($bullets))
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:14px 0 18px;">
      @foreach ($bullets as $item)
        <tr>
          <td valign="top" bgcolor="#FFFFFF" style="padding:0 0 10px;font-size:15px;line-height:1.6;color:#111827;background-color:#FFFFFF;">
            &bull;&nbsp;<strong>{{ $item['title'] }}:</strong> {{ $item['body'] }}
          </td>
        </tr>
      @endforeach
    </table>
  @endif

  @if (! empty($otpCode))
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:18px 0;">
      <tr>
        <td align="center" bgcolor="#F8FAFC" style="background-color:#F8FAFC;border:1px solid #E5E7EB;border-radius:12px;padding:18px 16px;">
          <p style="margin:0 0 6px;font-size:12px;font-weight:600;color:#6B7280;">
            Verification Code
          </p>
          <p class="email-otp-code" style="margin:0;font-size:28px;font-weight:700;letter-spacing:6px;color:#0B1F4A;font-variant-numeric:tabular-nums;">
            {{ $otpCode }}
          </p>
          @if (! empty($otpNote))
            <p style="margin:8px 0 0;font-size:12px;color:#6B7280;font-weight:500;">
              {{ $otpNote }}
            </p>
          @endif
        </td>
      </tr>
    </table>
  @endif

  @if (! empty($ctaLabel) && ! empty($ctaUrl))
    <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:22px 0;">
      <tr>
        <td align="center" bgcolor="#2563EB" style="background-color:#2563EB;border-radius:12px;">
          <a href="{{ $ctaUrl }}" style="display:inline-block;padding:13px 24px;font-size:15px;font-weight:600;color:#FFFFFF;text-decoration:none;border-radius:12px;">
            {{ $ctaLabel }}
          </a>
        </td>
      </tr>
    </table>
  @endif

  @if (! empty($footnote))
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top:8px;">
      <tr>
        <td bgcolor="#F8FAFC" style="background-color:#F8FAFC;border:1px solid #E5E7EB;border-radius:12px;padding:12px 14px;font-size:13px;line-height:1.5;color:#6B7280;">
          {{ $footnote }}
        </td>
      </tr>
    </table>
  @endif

  @if (! empty($signOff))
    <p style="margin:18px 0 0;font-size:14px;line-height:1.6;font-weight:600;color:#111827;">
      {{ $signOff }}
    </p>
  @endif
@endsection
