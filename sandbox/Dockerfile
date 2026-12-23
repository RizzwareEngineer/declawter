FROM node:24.24.0-bookworm-slim
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/browsers
RUN apt-get update \
  && apt-get install -y --no-install-recommends curl ca-certificates iproute2 libnss3-tools procps \
  && npm install -g @playwright/cli@0.1.27 \
  && cd /usr/local/lib/node_modules/@playwright/cli \
  && npx playwright install --with-deps chromium \
  && rm -rf /var/lib/apt/lists/* /root/.npm
RUN mkdir -p /sandbox /agent && useradd -m -u 1500 sandbox && chown sandbox:sandbox /sandbox /agent
COPY browser.json start-browser.sh mail.mjs /opt/declawter/
