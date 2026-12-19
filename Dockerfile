FROM node:24-alpine
WORKDIR /app
COPY server.mjs seed.mjs import.mjs backup.mjs package.json ./
COPY public ./public
ENV NODE_ENV=production PORT=3000 PASTORALIA_DB=/data/data.db
VOLUME /data
USER node
EXPOSE 3000
CMD ["node", "server.mjs"]
