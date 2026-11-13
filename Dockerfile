FROM node:24-bookworm

WORKDIR /app

COPY . .
RUN npm ci

ENV NODE_ENV=development
EXPOSE 18082

CMD ["npm", "-w", "@logistics/api", "run", "start"]
