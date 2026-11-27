FROM node:24-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
ENV PORT=3050
ENV DATA_DIR=/data/db
ENV UPLOADS_DIR=/data/uploads
EXPOSE 3050
CMD ["node", "server.js"]
