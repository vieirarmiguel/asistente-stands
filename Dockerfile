FROM node:22-slim
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --prod --frozen-lockfile
COPY src ./src
COPY perfil.example.md ./
# Usuario sin privilegios; los tokens cifrados viven en el volumen /app/data
RUN mkdir -p data && chown -R node:node /app
USER node
VOLUME ["/app/data"]
CMD ["node", "--import", "tsx", "src/main.ts"]
