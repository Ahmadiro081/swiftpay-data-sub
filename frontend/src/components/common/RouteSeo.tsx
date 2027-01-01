import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';

const SITE_ORIGIN = 'https://swiftpaydatasub.com.ng';
const DEFAULT_OG_IMAGE = `${SITE_ORIGIN}/images/danmusa-logo-landing.png`;

interface PageSeoConfig {
  title: string;
  description: string;
  canonicalPath?: string;
  robots: string;
}

const PUBLIC_SEO: Record<string, PageSeoConfig> = {
  '/': {
    title: 'SWIFTPAY DATA SUB — Fast, Secure & Reliable Digital Services',
    description:
      'Buy affordable MTN, Airtel, Glo, and 9mobile data bundles, recharge airtime, pay electricity and cable TV bills, and fund your wallet instantly with SWIFTPAY DATA SUB.',
    canonicalPath: '/',
    robots: 'index, follow',
  },
  '/services': {
    title: 'Services — Mobile Data, Airtime, Bills & Exam PINs | SWIFTPAY DATA SUB',
    description:
      'Explore instant VTU services on SWIFTPAY DATA SUB: cheap SME and corporate data plans, VTU airtime top-up, electricity tokens, cable TV subscriptions, and WAEC/NECO PINs.',
    canonicalPath: '/services',
    robots: 'index, follow',
  },
  '/pricing': {
    title: 'Data & Airtime Pricing — Live Nigerian VTU Rates | SWIFTPAY DATA SUB',
    description:
      'View transparent customer and reseller pricing for MTN, Airtel, Glo, and 9mobile data bundles and airtime discounts on SWIFTPAY DATA SUB.',
    canonicalPath: '/pricing',
    robots: 'index, follow',
  },
  '/about': {
    title: 'About Us — Reliable Nigerian Digital Services | SWIFTPAY DATA SUB',
    description:
      'Learn about SWIFTPAY DATA SUB, our Katsina-based VTU infrastructure, automated wallet funding, and commitment to fast, reliable digital top-ups across Nigeria.',
    canonicalPath: '/about',
    robots: 'index, follow',
  },
  '/contact': {
    title: 'Contact Support — Help & Reseller Inquiries | SWIFTPAY DATA SUB',
    description:
      'Contact SWIFTPAY DATA SUB support via email or WhatsApp for transaction assistance, reseller onboarding, and VTU inquiries.',
    canonicalPath: '/contact',
    robots: 'index, follow',
  },
  '/privacy-policy': {
    title: 'Privacy Policy | SWIFTPAY DATA SUB',
    description:
      'Read the SWIFTPAY DATA SUB Privacy Policy covering personal data, wallet security, third-party VTU/payment processors, and account deletion requests.',
    canonicalPath: '/privacy-policy',
    robots: 'index, follow',
  },
};

function resolveSeoConfig(pathname: string): PageSeoConfig {
  const normalized = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  if (PUBLIC_SEO[normalized]) {
    return PUBLIC_SEO[normalized];
  }

  if (normalized.startsWith('/admin')) {
    return {
      title: 'Admin Console | SWIFTPAY DATA SUB',
      description: 'Private administrative console for SWIFTPAY DATA SUB.',
      robots: 'noindex, nofollow',
    };
  }

  if (normalized.startsWith('/reseller')) {
    return {
      title: 'Reseller Portal | SWIFTPAY DATA SUB',
      description: 'Private reseller portal for SWIFTPAY DATA SUB.',
      robots: 'noindex, nofollow',
    };
  }

  if (normalized.startsWith('/dashboard')) {
    return {
      title: 'Customer Portal | SWIFTPAY DATA SUB',
      description: 'Private customer wallet and VTU portal for SWIFTPAY DATA SUB.',
      robots: 'noindex, nofollow',
    };
  }

  if (
    normalized === '/login' ||
    normalized === '/register' ||
    normalized === '/forgot-password' ||
    normalized === '/verify-email' ||
    normalized === '/account-verification'
  ) {
    return {
      title: 'Account Access | SWIFTPAY DATA SUB',
      description: 'Sign in or verify your SWIFTPAY DATA SUB account.',
      robots: 'noindex, nofollow',
    };
  }

  return PUBLIC_SEO['/'];
}

function upsertMeta(attrName: 'name' | 'property', attrValue: string, content: string): void {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[${attrName}="${attrValue}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attrName, attrValue);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function upsertCanonical(href: string | undefined): void {
  const existing = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!href) {
    if (existing) existing.remove();
    return;
  }
  if (existing) {
    existing.setAttribute('href', href);
    return;
  }
  const link = document.createElement('link');
  link.setAttribute('rel', 'canonical');
  link.setAttribute('href', href);
  document.head.appendChild(link);
}

export function RouteSeo() {
  const { pathname } = useLocation();

  useEffect(() => {
    const seo = resolveSeoConfig(pathname);
    const canonicalUrl = seo.canonicalPath ? `${SITE_ORIGIN}${seo.canonicalPath}` : undefined;

    document.title = seo.title;
    upsertMeta('name', 'description', seo.description);
    upsertMeta('name', 'robots', seo.robots);
    upsertCanonical(canonicalUrl);

    upsertMeta('property', 'og:title', seo.title);
    upsertMeta('property', 'og:description', seo.description);
    upsertMeta('property', 'og:url', canonicalUrl || `${SITE_ORIGIN}/`);
    upsertMeta('property', 'og:image', DEFAULT_OG_IMAGE);

    upsertMeta('name', 'twitter:title', seo.title);
    upsertMeta('name', 'twitter:description', seo.description);
    upsertMeta('name', 'twitter:image', DEFAULT_OG_IMAGE);
  }, [pathname]);

  return null;
}
