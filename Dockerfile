# Сборка фронтенда
FROM node:24-alpine AS web
WORKDIR /web
COPY package.json package-lock.json ./
RUN npm ci
COPY index.html tsconfig.json vite.config.ts components.json ./
COPY public ./public
COPY src ./src
RUN npm run build

# Сервер + статика
FROM python:3.13-slim
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 STATIC_DIR=/app/dist DATABASE_PATH=/data/unitou.db
COPY server/requirements.txt ./server/requirements.txt
RUN pip install --no-cache-dir -r server/requirements.txt
COPY server ./server
COPY gemini_keys.txt ./gemini_keys.txt
COPY --from=web /web/dist ./dist
WORKDIR /app/server
EXPOSE 8000
# Хостинги (Render, Railway) передают порт в переменной PORT.
CMD ["sh", "-c", "python -m uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
