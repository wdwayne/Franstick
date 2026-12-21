import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router';
import { AdminLayout, Layout } from './components/Layout';
import { Spinner } from './components/ui';
import { useAuth } from './lib/auth';
import Account from './pages/Account';
import { AcceptInvite, ForgotPassword, Login, Register, ResetPassword, VerifyEmail } from './pages/Auth';
import Cart from './pages/Cart';
import Catalogue from './pages/Catalogue';
import Checkout from './pages/Checkout';
import { NewRequest, RequestDetail, RequestList } from './pages/CustomRequests';
import { OrderDetail, OrderList } from './pages/Orders';
import ProductDetail from './pages/ProductDetail';
import { AdminCategories, AdminProductForm, AdminProducts } from './pages/admin/AdminCatalogue';
import { AdminDashboard, AdminInvitations, AdminNotifications, AdminOrderDetail, AdminOrders } from './pages/admin/AdminOps';
import { AdminRequestDetail, AdminRequests } from './pages/admin/AdminRequests';

/** Route guards are a UX convenience only - the API enforces every permission again (never trust the client). */
function Guard({ role }: { role?: 'ADMIN' | 'CUSTOMER' }) {
  const { user, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <Spinner />;
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname)}`} replace />;
  if (role && user.role !== role) return <Navigate to="/" replace />;
  return <Outlet />;
}
const NotFound = () => (
  <div className="sticker mx-auto max-w-md p-8 text-center">
    <h1 className="text-2xl font-black">Page not found</h1>
    <p className="mt-2">That page doesn’t exist.</p>
  </div>
);

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Catalogue />} />
        <Route path="products/:id" element={<ProductDetail />} />
        <Route path="cart" element={<Cart />} />
        <Route path="login" element={<Login />} />
        <Route path="register" element={<Register />} />
        <Route path="verify-email" element={<VerifyEmail />} />
        <Route path="forgot-password" element={<ForgotPassword />} />
        <Route path="reset-password" element={<ResetPassword />} />
        <Route path="admin/accept-invite" element={<AcceptInvite />} />
        <Route element={<Guard />}>
          <Route path="account" element={<Account />} />
          <Route path="checkout" element={<Checkout />} />
          <Route path="orders" element={<OrderList />} />
          <Route path="orders/:id" element={<OrderDetail />} />
          <Route path="custom-requests" element={<RequestList />} />
          <Route path="custom-requests/new" element={<NewRequest />} />
          <Route path="custom-requests/:id" element={<RequestDetail />} />
        </Route>
        <Route element={<Guard role="ADMIN" />}>
          <Route path="admin" element={<AdminLayout />}>
            <Route index element={<AdminDashboard />} />
            <Route path="orders" element={<AdminOrders />} />
            <Route path="orders/:id" element={<AdminOrderDetail />} />
            <Route path="requests" element={<AdminRequests />} />
            <Route path="requests/:id" element={<AdminRequestDetail />} />
            <Route path="products" element={<AdminProducts />} />
            <Route path="products/new" element={<AdminProductForm />} />
            <Route path="products/:id" element={<AdminProductForm />} />
            <Route path="categories" element={<AdminCategories />} />
            <Route path="notifications" element={<AdminNotifications />} />
            <Route path="invitations" element={<AdminInvitations />} />
          </Route>
        </Route>
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
