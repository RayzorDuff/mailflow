ARG NODE_BASE=node:22-alpine
FROM --platform=$BUILDPLATFORM ${NODE_BASE} AS deps

WORKDIR /app

COPY backend/package.json backend/package-lock.json ./
# This stage runs on the build machine, but sharp's prebuilt image library is native code: install
# the one for the platform being built (an arm64 image built on amd64 needs the arm64 binary).
ARG TARGETARCH
RUN npm ci --omit=dev --os=linux --libc=musl --cpu="$([ "$TARGETARCH" = arm64 ] && echo arm64 || echo x64)"

FROM ${NODE_BASE} AS runtime

# Runtime uses the built application dependencies. Remove npm and Yarn so their
# bundled development dependency trees cannot be invoked in the service.
RUN rm -rf /usr/local/lib/node_modules /opt/yarn* && \
    rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
          /usr/local/bin/yarn /usr/local/bin/yarnpkg && \
    apk add --no-cache 'busybox>=1.37.0-r32' 'busybox-binsh>=1.37.0-r32' \
        'ssl_client>=1.37.0-r32' 'libcrypto3>=3.5.10-r0' 'libssl3>=3.5.10-r0'

WORKDIR /app

ARG BUILD_SHA
ARG APP_VERSION
ENV BUILD_SHA=${BUILD_SHA:-dev}

COPY --from=deps /app/node_modules ./node_modules
COPY . /repo
RUN cp /repo/backend/package.json ./package.json && \
    cp -R /repo/backend/src ./src && \
    cp -R /repo/backend/migrations ./migrations && \
    APP_VERSION_VALUE="${APP_VERSION:-$(node -p "require('./package.json').version")}"; \
    APP_VERSION_VALUE="$(printf '%s' "$APP_VERSION_VALUE" | sed 's/^v[.]//' | sed 's/^v//')"; \
    printf '{"version":"%s"}\n' "$APP_VERSION_VALUE" > ./build-meta.json && \
    mkdir -p /var/cache/mailflow/images && \
    chown -R node:node /app /var/cache/mailflow && \
    rm -rf /repo

USER node

EXPOSE 3000

CMD ["node", "src/index.js"]
