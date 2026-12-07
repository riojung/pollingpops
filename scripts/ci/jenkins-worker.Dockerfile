FROM node:22-bookworm AS node22
FROM node:26-bookworm AS node26
FROM prom/prometheus:v3.5.0@sha256:63805ebb8d2b3920190daf1cb14a60871b16fd38bed42b857a3182bc621f4996 AS prometheus
FROM prom/alertmanager@sha256:690c7b525f4367aa91f73e2f91c632206d32e97c6384bdbf2fb7a861b420340d AS alertmanager
FROM otel/opentelemetry-collector-contrib@sha256:fd328de2552466ad78385e1b1289c3f2402b1c45f265b252aab1955b42845ac1 AS collector

FROM mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f

USER root
COPY --from=node22 /usr/local/ /opt/node22/
COPY --from=node26 /usr/local/ /opt/node26/
COPY --from=prometheus /bin/promtool /usr/local/bin/promtool
COPY --from=alertmanager /bin/amtool /usr/local/bin/amtool
COPY --from=collector /otelcol-contrib /usr/local/bin/otelcol-contrib

ENV PATH="/opt/node22/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin" \
    HOME="/home/pwuser" \
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
    COREPACK_ENABLE_AUTO_PIN=0

RUN apt-get update \
    && apt-get install --yes --no-install-recommends ca-certificates git iptables \
    && rm -rf /var/lib/apt/lists/* \
    && npm install --global --prefix /usr/local --cache /tmp/npm-cache pnpm@10.15.1 \
    && rm -rf /tmp/npm-cache \
    && install -d -o pwuser -g pwuser /workspace/repo /reports \
    && chmod -R a+rX /opt/node22 /opt/node26

# Keep the staged script readable and its destination directory traversable by pwuser.
COPY --chown=0:0 --chmod=0444 jenkins-checks.sh /opt/pollingpops/jenkins-checks.sh
COPY --chown=0:0 --chmod=0444 jenkins-beta-coverage.mjs /opt/pollingpops/jenkins-beta-coverage.mjs
RUN chmod 0755 /opt/pollingpops

USER pwuser
WORKDIR /workspace/repo
