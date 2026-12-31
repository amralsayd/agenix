# The browser that opens web pages for the workflows. It has no way out except through the gate of the app.
FROM node:26-slim
ENV PLAYWRIGHT_BROWSERS_PATH=/browsers
# The same version as playwright-core in project/package.json.
RUN npm install -g --no-fund --no-audit playwright@1.66.1 \
  && playwright install --with-deps --only-shell chromium \
  && apt-get install -y --no-install-recommends fonts-noto-core \
  && rm -rf /var/lib/apt/lists/* /root/.npm
USER node
EXPOSE 3000
CMD ["playwright", "run-server", "--host", "0.0.0.0", "--port", "3000"]
