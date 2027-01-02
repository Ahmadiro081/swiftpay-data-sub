import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { ArrowRight, Mail, Menu, MessageCircle, X } from 'lucide-react';
import { BrandLogo } from '../common/BrandAndNetwork';
import { useAppState } from '../../contexts/AppStateContext';
import { DS_ICON_STROKE } from '../../design-system';
import { isAdminRole } from '../../types';
import { cn } from '../../utils/cn';

const NAV_LINKS = [
  { to: '/', label: 'Home' },
  { to: '/services', label: 'Services' },
  { to: '/pricing', label: 'Pricing' },
  { to: '/about', label: 'About' },
  { to: '/contact', label: 'Contact' },
] as const;

export function PublicLayout() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const { currentUser } = useAppState();
  const location = useLocation();

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname, location.hash]);

  const portalHome = isAdminRole(currentUser?.role)
    ? '/admin'
    : currentUser?.role === 'reseller'
      ? '/reseller'
      : '/dashboard';

  const currentYear = new Date().getFullYear();

  return (
    <div className="min-h-screen flex flex-col bg-white text-[#111827] font-sans antialiased">
      <header className="sticky top-0 z-40 bg-white border-b border-[#E5E7EB]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <Link to="/" className="shrink-0 focus:outline-none">
            <BrandLogo />
          </Link>

          <nav aria-label="Main navigation" className="hidden lg:flex items-center gap-1">
            {NAV_LINKS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                className={({ isActive }) =>
                  cn(
                    'px-3.5 py-2 rounded-[8px] text-sm font-medium transition-colors',
                    isActive
                      ? 'bg-[#EAF0FF] text-[#0B3CFF]'
                      : 'text-[#4B5563] hover:text-[#111827] hover:bg-[#F6F8FF]'
                  )
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>

          <div className="hidden lg:flex items-center gap-3 shrink-0">
            {currentUser ? (
              <Link
                to={portalHome}
                className="inline-flex items-center gap-2 h-10 px-4 rounded-[12px] bg-[#0B3CFF] hover:bg-[#0930CC] text-white text-sm font-semibold transition-colors"
              >
                <span>Open Dashboard</span>
                <ArrowRight className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
              </Link>
            ) : (
              <>
                <Link
                  to="/login"
                  className="inline-flex items-center justify-center h-10 px-4 rounded-[14px] text-sm font-semibold text-[#111827] hover:bg-[#F6F8FF] transition-colors"
                >
                  Login
                </Link>
                <Link
                  to="/register"
                  className="inline-flex items-center justify-center h-10 px-4 rounded-[14px] bg-[#0B3CFF] hover:bg-[#0930CC] text-white text-sm font-semibold transition-colors"
                >
                  Create Account
                </Link>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            className="lg:hidden inline-flex items-center justify-center h-10 w-10 rounded-[12px] border border-[#E5E7EB] text-[#111827] hover:bg-[#F6F8FF] transition-colors cursor-pointer"
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileMenuOpen}
          >
            {mobileMenuOpen ? (
              <X className="h-5 w-5" strokeWidth={DS_ICON_STROKE} />
            ) : (
              <Menu className="h-5 w-5" strokeWidth={DS_ICON_STROKE} />
            )}
          </button>
        </div>

        {mobileMenuOpen && (
          <div className="lg:hidden border-t border-[#E5E7EB] bg-white">
            <nav aria-label="Mobile navigation" className="max-w-7xl mx-auto px-4 py-4 space-y-1">
              {NAV_LINKS.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === '/'}
                  className={({ isActive }) =>
                    cn(
                      'block rounded-[8px] px-3.5 py-2.5 text-sm font-medium transition-colors',
                      isActive
                        ? 'bg-[#EAF0FF] text-[#0B3CFF]'
                        : 'text-[#111827] hover:bg-[#F6F8FF]'
                    )
                  }
                >
                  {item.label}
                </NavLink>
              ))}

              <div className="pt-3 mt-3 border-t border-[#E5E7EB] grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {currentUser ? (
                  <Link
                    to={portalHome}
                    className="sm:col-span-2 inline-flex items-center justify-center gap-2 h-12 px-4 rounded-[12px] bg-[#0B3CFF] hover:bg-[#0930CC] text-white text-sm font-semibold transition-colors"
                  >
                    <span>Open Dashboard</span>
                    <ArrowRight className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
                  </Link>
                ) : (
                  <>
                    <Link
                      to="/login"
                      className="inline-flex items-center justify-center h-12 px-4 rounded-[12px] border border-[#D1D5DB] bg-white text-[#111827] text-sm font-semibold hover:bg-[#F6F8FF] transition-colors"
                    >
                      Sign In
                    </Link>
                    <Link
                      to="/register"
                      className="inline-flex items-center justify-center h-12 px-4 rounded-[12px] bg-[#0B3CFF] hover:bg-[#0930CC] text-white text-sm font-semibold transition-colors"
                    >
                      Create Account
                    </Link>
                  </>
                )}
              </div>
            </nav>
          </div>
        )}
      </header>

      <main className="flex-1">
        <Outlet />
      </main>

      <footer className="bg-[#071633] text-white border-t border-[#1E3A8A]/40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8">
            <div className="space-y-3">
              <BrandLogo inverted />
              <p className="text-sm text-[#CBD5E1] leading-relaxed">
                Instant data bundles, airtime top-ups, and bill payments across Nigeria.
              </p>
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#94A3B8] mb-3">
                Quick Links
              </h3>
              <ul className="space-y-2 text-sm text-[#E2E8F0]">
                <li>
                  <Link to="/" className="hover:text-white transition-colors">
                    Home
                  </Link>
                </li>
                <li>
                  <Link to="/pricing" className="hover:text-white transition-colors">
                    Pricing
                  </Link>
                </li>
                <li>
                  <Link to="/about" className="hover:text-white transition-colors">
                    About
                  </Link>
                </li>
                <li>
                  <Link to="/contact" className="hover:text-white transition-colors">
                    Contact
                  </Link>
                </li>
              </ul>
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#94A3B8] mb-3">
                Services
              </h3>
              <ul className="space-y-2 text-sm text-[#E2E8F0]">
                <li>
                  <Link to="/services" className="hover:text-white transition-colors">
                    Data Bundles
                  </Link>
                </li>
                <li>
                  <Link to="/services" className="hover:text-white transition-colors">
                    Airtime Top-Up
                  </Link>
                </li>
                <li>
                  <Link to="/services" className="hover:text-white transition-colors">
                    Bill Payments &amp; Exam PINs
                  </Link>
                </li>
                <li>
                  <Link to="/register" className="hover:text-white transition-colors">
                    Reseller &amp; API Access
                  </Link>
                </li>
              </ul>
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#94A3B8] mb-3">
                Support &amp; Legal
              </h3>
              <ul className="space-y-2.5 text-sm text-[#E2E8F0]">
                <li className="flex items-center gap-2">
                  <Mail className="h-4 w-4 text-[#94A3B8] shrink-0" strokeWidth={DS_ICON_STROKE} />
                  <a href="mailto:support@swiftpaydatasub.com.ng" className="hover:text-white transition-colors">
                    support@swiftpaydatasub.com.ng
                  </a>
                </li>
                <li className="flex items-center gap-2">
                  <MessageCircle className="h-4 w-4 text-[#94A3B8] shrink-0" strokeWidth={DS_ICON_STROKE} />
                  <Link to="/contact" className="hover:text-white transition-colors">
                    Contact Support
                  </Link>
                </li>
                <li>
                  <Link to="/privacy-policy" className="hover:text-white transition-colors">
                    Privacy Policy
                  </Link>
                </li>
                <li>
                  <Link to="/terms" className="hover:text-white transition-colors">
                    Terms of Service
                  </Link>
                </li>
              </ul>
            </div>
          </div>

          <div className="mt-10 pt-6 border-t border-white/10 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[#94A3B8]">
            <p>&copy; {currentYear} SWIFTPAY DATA SUB. All rights reserved.</p>
            <div className="flex items-center gap-4">
              <Link to="/privacy-policy" className="hover:text-white transition-colors">
                Privacy Policy
              </Link>
              <Link to="/terms" className="hover:text-white transition-colors">
                Terms of Service
              </Link>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
