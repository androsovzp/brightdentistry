# Збирати з кореня репозиторію: кабінет бере токени й базові стилі з ../styles, а стилі розмови й статусів — з ../panel/src/panel.css.
#   docker compose up --build
FROM node:24-alpine AS build
WORKDIR /repo/cabinet
COPY cabinet/package.json cabinet/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY styles /repo/styles
COPY panel/src/panel.css /repo/panel/src/panel.css
COPY cabinet ./
RUN npm test && npm run build

FROM nginx:stable-alpine
COPY cabinet/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /repo/cabinet/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --start-interval=1s CMD wget -qO /dev/null http://127.0.0.1/ || exit 1
