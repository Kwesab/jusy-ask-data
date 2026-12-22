# Local Development Setup

## Quick Start

### 1. Create `.env` file in project root

Create a `.env` file in the project root with:

```env
# Backend API URL for local development
VITE_API_BASE_URL=http://localhost:3001

# OR use your production backend:
# VITE_API_BASE_URL=https://data-site-lzls.onrender.com
```

### 2. Start Backend (Terminal 1)

```bash
cd backend
npm install
npm run dev
```

Backend will run on `http://localhost:3001`

### 3. Start Frontend (Terminal 2)

```bash
# In project root
npm run dev
```

Frontend will run on `http://localhost:8080`

### 4. Verify Configuration

1. Open browser console
2. You should see: `🔗 API Base URL: http://localhost:3001` (or your configured URL)
3. Check Vite dev server logs - should show: `🔄 Proxying API requests to: http://localhost:3001`

## Troubleshooting

### Still hitting localhost:8080/api

**Problem:** Frontend is still using `/api/auth/login` instead of the configured backend URL.

**Solutions:**
1. **Check `.env` file exists** in project root
2. **Restart dev server** - Vite needs to be restarted to pick up new env variables
3. **Check browser console** - Should show the API base URL being used
4. **Verify `getApiUrl()` is being used** - All API calls should use `getApiUrl("/endpoint")` not hardcoded `/api/endpoint`

### Environment Variable Not Loading

1. Make sure `.env` is in project root (same level as `package.json`)
2. Variable must start with `VITE_` to be exposed to frontend
3. Restart dev server after changing `.env`
4. Check Vite logs for environment variable loading

### Proxy Not Working

If you see proxy errors in Vite logs:
1. Make sure backend is running on the port specified in `VITE_API_BASE_URL`
2. Check `vite.config.ts` proxy configuration
3. Verify `VITE_USE_INTEGRATED_BACKEND` is not set to `"true"`

## Switching Between Local and Production Backend

**Use Local Backend:**
```env
VITE_API_BASE_URL=http://localhost:3001
```

**Use Production Backend:**
```env
VITE_API_BASE_URL=https://data-site-lzls.onrender.com
```

**Remember:** Restart the dev server after changing `.env`!
