FROM eclipse-temurin:21-jdk

ARG TARGETARCH
ARG DEBIAN_FRONTEND=noninteractive

RUN apt-get update && \
    apt-get install -y --no-install-recommends ca-certificates curl nodejs npm && \
    rm -rf /var/lib/apt/lists/*

WORKDIR /opt/mcsmanager/daemon
COPY daemon/ ./

RUN npm ci --omit=dev --no-fund --no-audit && \
    mkdir -p lib && \
    case "$TARGETARCH" in \
      amd64) binary_arch=x64 ;; \
      arm64) binary_arch=arm64 ;; \
      *) echo "Unsupported architecture: $TARGETARCH" >&2; exit 1 ;; \
    esac && \
    curl -fsSL "https://github.com/MCSManager/Zip-Tools/releases/latest/download/file_zip_linux_${binary_arch}" -o "lib/file_zip_linux_${binary_arch}" && \
    curl -fsSL "https://github.com/MCSManager/Zip-Tools/releases/latest/download/7z_linux_${binary_arch}" -o "lib/7z_linux_${binary_arch}" && \
    curl -fsSL "https://github.com/MCSManager/PTY/releases/download/latest/pty_linux_${binary_arch}" -o "lib/pty_linux_${binary_arch}" && \
    chmod 755 lib/*

EXPOSE 24444
ENV MCSM_INSTANCES_BASE_PATH=/opt/mcsmanager/daemon/data/InstanceData
VOLUME ["/opt/mcsmanager/daemon/data", "/opt/mcsmanager/daemon/logs"]

CMD ["node", "app.js", "--max-old-space-size=8192"]
