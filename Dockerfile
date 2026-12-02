# LedgerFlow sync server.
# With MONGODB_URI set it stores data in MongoDB (no disk needed). Without it, it needs a persistent disk mounted at /data.
FROM node:22-slim
WORKDIR /app
COPY server/package.json ./server/package.json
RUN cd server && npm install --omit=dev --no-audit --no-fund
COPY server ./server
COPY www ./www
ENV PORT=8787 DATA_DIR=/data
VOLUME /data
EXPOSE 8787
CMD ["node", "server/server.js"]
