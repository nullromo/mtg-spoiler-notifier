import '@fontsource-variable/figtree';
import './styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { App } from './App.tsx';

const root = document.getElementById('root');
if (root === null) {
    throw new Error('The page has no root element.');
}
// only this kind of router can ask before somebody leaves a page
const router = createBrowserRouter([{ element: <App />, path: '*' }]);
createRoot(root).render(
    <StrictMode>
        <RouterProvider router={router} />
    </StrictMode>,
);
