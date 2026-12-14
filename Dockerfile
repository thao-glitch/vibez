# Vibez full-stack image (API + WebRTC signaling + static client).
# Works on Render, Railway, Fly.io, Koyeb, any VPS or Kubernetes.
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server ./server
COPY supabase ./supabase
COPY --from=build /app/dist ./dist
EXPOSE 8787
CMD ["node", "server/index.js"]
