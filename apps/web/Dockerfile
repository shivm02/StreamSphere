FROM node:22-alpine AS builder
WORKDIR /app
COPY apps/web/package.json ./
RUN npm install
COPY apps/web ./
ARG NEXT_PUBLIC_API_URL=http://localhost:4014/api/v1
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
RUN npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/package.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/.next ./.next
COPY --from=builder /app/public ./public
EXPOSE 3014
CMD ["npm", "run", "start"]
