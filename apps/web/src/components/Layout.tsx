import { Link, NavLink, Outlet, useNavigate } from 'react-router';
import { useAuth } from '../lib/auth';
import { useCart } from '../lib/cart';

import navLogo from '../assets/NavLogo@1x.png';

const navCls = ({ isActive }: { isActive: boolean }) => `rounded-lg px-3 py-1.5 text-sm font-bold ${isActive ? 'bg-ink text-white' : 'hover:bg-accent/50'}`;

export function Layout() {
  const { user, logout } = useAuth();
  const { count } = useCart();
  const nav = useNavigate();
  return (
    <div className="flex min-h-screen flex-col">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-accent focus:p-2">
        Skip to content
      </a>
      <header className="border-b-2 border-ink bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-3">
          <Link to="/" className="flex items-center gap-2 text-xl font-black">
            <img className='h-8 w-auto object-contain sm:h-10' src={navLogo} alt='Franstick logo' />
          </Link>
          <nav aria-label="Main" className="flex flex-wrap items-center gap-1">
            <NavLink to="/" end className={navCls}>
              Shop
            </NavLink>
            <NavLink to="/custom-requests" className={navCls}>
              Custom stickers
            </NavLink>
            <NavLink to="/cart" className={navCls}>
              Cart
              {count > 0 && (
                <span className="ml-1 rounded-full bg-accent px-1.5 text-xs text-ink" aria-label={`${count} items`}>
                  {count}
                </span>
              )}
            </NavLink>
            {user?.role === 'CUSTOMER' && (
              <NavLink to="/orders" className={navCls}>
                Orders
              </NavLink>
            )}
            {user?.role === 'ADMIN' && (
              <NavLink to="/admin" className={navCls}>
                Admin
              </NavLink>
            )}
            {user ? (
              <>
                <NavLink to="/account" className={navCls}>
                  {user.name.split(' ')[0]}
                </NavLink>
                <button
                  className="rounded-lg px-3 py-1.5 text-sm font-bold hover:bg-accent/50"
                  onClick={async () => {
                    await logout();
                    nav('/');
                  }}
                >
                  Sign out
                </button>
              </>
            ) : (
              <>
                <NavLink to="/login" className={navCls}>
                  Sign in
                </NavLink>
                <Link to="/register" className="btn-primary !py-1.5">
                  Join
                </Link>
              </>
            )}
          </nav>
        </div>
      </header>
      <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">
        <Outlet />
      </main>
      <footer className="border-t-2 border-ink bg-white py-6 text-center text-sm text-neutral-600">
        Made in Jamaica · Cash on delivery · Delivery to Kingston, Christiana &amp; Mandeville
      </footer>
    </div>
  );
}

export function AdminLayout() {
  const items: [string, string, boolean?][] = [
    ['/admin', 'Dashboard', true],
    ['/admin/orders', 'Orders'],
    ['/admin/requests', 'Custom requests'],
    ['/admin/products', 'Products'],
    ['/admin/categories', 'Categories'],
    ['/admin/notifications', 'Emails'],
    ['/admin/invitations', 'Admins'],
  ];
  return (
    <div className="grid gap-6 md:grid-cols-[200px_1fr]">
      <nav aria-label="Admin" className="sticker h-fit p-2">
        <ul className="flex flex-wrap gap-1 md:flex-col">
          {items.map(([to, label, end]) => (
            <li key={to}>
              <NavLink to={to} end={end} className={navCls}>
                {label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <div className="min-w-0">
        <Outlet />
      </div>
    </div>
  );
}