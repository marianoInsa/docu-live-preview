FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM nginx:alpine
COPY --from=build /app/dist /usr/share/nginx/html
RUN printf 'server {\n    listen 80;\n    root /usr/share/nginx/html;\n    index index.html;\n    gzip on;\n    gzip_comp_level 5;\n    gzip_min_length 256;\n    gzip_vary on;\n    gzip_types text/plain text/css application/javascript text/javascript application/json image/svg+xml application/xml;\n    location = /index.html {\n        add_header Cache-Control "no-cache";\n    }\n    location ^~ /assets/ {\n        expires 1y;\n        add_header Cache-Control "public, immutable";\n    }\n    location ~* \\.(?:css|png|svg|webp|ico|woff2?)$ {\n        expires 1d;\n        add_header Cache-Control "public";\n    }\n    location / {\n        try_files $uri $uri/ /index.html;\n    }\n}\n' > /etc/nginx/conf.d/default.conf
EXPOSE 80
