import '@fontsource-variable/archivo/wght.css';
import { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/base.css';

// Two separate apps share an origin; visitors never download the admin panel, or the reverse.
const Admin = lazy(() => import('./admin/Admin.tsx'));
const Visit = lazy(() => import('./ui/Visit.tsx'));

const isAdmin = /^\/admin\/?$/.test(window.location.pathname);

createRoot(document.getElementById('root')!).render(<Suspense fallback={null}>{isAdmin ? <Admin /> : <Visit />}</Suspense>);
