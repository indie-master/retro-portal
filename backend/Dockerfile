FROM node:22-alpine
WORKDIR /app
COPY --chmod=0644 package.json ./
RUN npm install --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY --chmod=0644 *.js ./
USER node
CMD ["node", "bootstrap-run.js"]
