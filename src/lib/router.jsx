import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';

const RouterContext = createContext({
  pathname: '/',
  search: '',
  navigate: () => {},
});

export function RouterProvider({ children }) {
  const [location, setLocation] = useState(() => ({
    pathname: window.location.pathname || '/',
    search: window.location.search || '',
  }));

  useEffect(() => {
    const onPopState = () => {
      setLocation({
        pathname: window.location.pathname || '/',
        search: window.location.search || '',
      });
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((to, { replace = false } = {}) => {
    const targetUrl = new URL(to, window.location.origin);
    if (replace) {
      window.history.replaceState({}, '', targetUrl.pathname + targetUrl.search);
    } else {
      window.history.pushState({}, '', targetUrl.pathname + targetUrl.search);
    }
    setLocation({
      pathname: targetUrl.pathname,
      search: targetUrl.search,
    });
    window.scrollTo(0, 0);
  }, []);

  return (
    <RouterContext.Provider value={{ ...location, navigate }}>{children}</RouterContext.Provider>
  );
}

export function useRouter() {
  return useContext(RouterContext);
}

export function Link({ to, className = '', children, onClick, ...props }) {
  const { navigate } = useRouter();
  return (
    <a
      href={to}
      className={className}
      onClick={(e) => {
        if (onClick) onClick(e);
        if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        navigate(to);
      }}
      {...props}
    >
      {children}
    </a>
  );
}
