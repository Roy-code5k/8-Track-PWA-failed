import axios from 'axios';
import { useAuthStore } from '../store/authStore';

const api = axios.create({
    baseURL: import.meta.env.VITE_API_URL || 'http://localhost:5000/api',
    withCredentials: true, // Send HttpOnly cookie with every request
    timeout: 12000,        // 12 s — prevents infinite "Saving..." when server is unreachable
});

let initialRefreshPromise = null;

// Attach access token to every request.
// If the page just reloaded (isAuthenticated is true but accessToken is null),
// fetch the refresh token BEFORE sending the request to avoid 401 Console Errors.
api.interceptors.request.use(async (config) => {
    const { accessToken, isAuthenticated } = useAuthStore.getState();

    // Avoid intercepting Auth routes
    if (isAuthenticated && !accessToken && !config.url.includes('/auth/')) {
        if (!initialRefreshPromise) {
            const refreshUrl = `${import.meta.env.VITE_API_URL || 'http://localhost:5000/api'}/auth/refresh`;
            initialRefreshPromise = axios
                .post(refreshUrl, {}, { withCredentials: true })
                .then(({ data }) => {
                    useAuthStore.getState().setAccessToken(data.accessToken);
                    return data.accessToken;
                })
                .catch((err) => {
                    useAuthStore.getState().logout();
                    window.location.href = '/auth';
                    throw err;
                })
                .finally(() => {
                    initialRefreshPromise = null;
                });
        }
        try {
            const token = await initialRefreshPromise;
            config.headers.Authorization = `Bearer ${token}`;
        } catch {
            // Already handled
        }
    } else if (accessToken) {
        config.headers.Authorization = `Bearer ${accessToken}`;
    }
    return config;
});

// On 401: silently try to refresh the token, then retry
let isRefreshing = false;
let failedQueue = [];

const processQueue = (error, token = null) => {
    failedQueue.forEach((prom) => {
        if (error) {
            prom.reject(error);
        } else {
            prom.resolve(token);
        }
    });
    failedQueue = [];
};

api.interceptors.response.use(
    (response) => response,
    async (error) => {
        const originalRequest = error.config;

        if (error.response?.status === 401 && !originalRequest._retry) {
            if (isRefreshing) {
                return new Promise((resolve, reject) => {
                    failedQueue.push({ resolve, reject });
                })
                    .then((token) => {
                        originalRequest.headers.Authorization = `Bearer ${token}`;
                        return api(originalRequest);
                    })
                    .catch((err) => Promise.reject(err));
            }

            originalRequest._retry = true;
            isRefreshing = true;

            try {
                const refreshUrl = `${import.meta.env.VITE_API_URL || 'http://localhost:5000/api'}/auth/refresh`;
                const { data } = await axios.post(refreshUrl, {}, { withCredentials: true });
                const { accessToken } = data;
                useAuthStore.getState().setAccessToken(accessToken);
                processQueue(null, accessToken);
                originalRequest.headers.Authorization = `Bearer ${accessToken}`;
                return api(originalRequest);
            } catch (refreshError) {
                processQueue(refreshError, null);
                useAuthStore.getState().logout();
                window.location.href = '/auth';
                return Promise.reject(refreshError);
            } finally {
                isRefreshing = false;
            }
        }

        return Promise.reject(error);
    }
);

export default api;
