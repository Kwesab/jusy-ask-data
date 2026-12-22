# Backend API Server

Standalone backend API server for the Data Site application.

## Setup

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Configure environment variables:**
   ```bash
   cp .env.example .env
   # Edit .env with your configuration
   ```

3. **Required environment variables:**
   - `DATABASE_URL` - PostgreSQL connection string
   - `PORT` - Server port (default: 3001)
   - `FRONTEND_URL` - Frontend application URL for CORS
   - `PAYSTACK_SECRET_KEY` - Paystack secret key
   - `PAYSTACK_PUBLIC_KEY` - Paystack public key
   - `JWT_SECRET` - Secret key for JWT tokens

## Development

```bash
npm run dev
```

Server will start on `http://localhost:3001`

## Production

1. **Build:**
   ```bash
   npm run build
   ```
   This compiles TypeScript to JavaScript in the `dist/` directory.

2. **Start:**
   ```bash
   npm start
   ```
   This runs the compiled `dist/server.js` file.

**Note:** Make sure all dependencies from `../server` and `../shared` are accessible at runtime. The build process compiles `server.ts` but the server code imports from parent directories which must be available.

## Deployment

### Using PM2

```bash
npm install -g pm2
pm2 start dist/server.js --name data-site-backend
pm2 save
pm2 startup
```

### Using Docker

```dockerfile
FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
COPY dist ./dist
COPY server ../server
RUN npm install --production
EXPOSE 3001
CMD ["node", "dist/server.js"]
```

### Environment Variables for Production

Make sure to set all required environment variables in your production environment:
- Database connection
- Frontend URL (for CORS)
- Paystack keys
- JWT secret

## API Endpoints

All API endpoints are prefixed with `/api`:

- `POST /api/auth/login` - User login
- `POST /api/auth/signup` - User registration
- `GET /api/packages` - Get data packages
- `POST /api/data-orders` - Create data order
- `GET /api/wallet` - Get wallet balance
- `POST /api/wallet/top-up` - Top up wallet
- ... and more

## CORS Configuration

The server is configured to accept requests from:
- The URL specified in `FRONTEND_URL`
- URLs in `ALLOWED_ORIGINS` (comma-separated)
- Default development URLs (localhost:8080, localhost:5173)

## Health Check

```bash
curl http://localhost:3001/api/ping
```
