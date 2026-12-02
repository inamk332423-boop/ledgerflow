# LedgerFlow sync server. Needs a persistent disk mounted at /data.
FROM node:22-slim
WORKDIR /app
COPY server ./server
COPY www ./www
ENV PORT=8787 DATA_DIR=/data
VOLUME /data
EXPOSE 8787
CMD ["node", "server/server.js"]
