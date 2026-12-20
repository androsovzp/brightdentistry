# Збирати з кореня репозиторію: панель бере токени й базові стилі з ../styles.
#   docker compose up --build
FROM node:24-alpine AS build
WORKDIR /repo/panel
COPY panel/package.json panel/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY styles /repo/styles
COPY panel ./
RUN npm test && npm run build

FROM nginx:stable-alpine
COPY panel/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /repo/panel/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --start-interval=1s CMD wget -qO /dev/null http://127.0.0.1/ || exit 1
