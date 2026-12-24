FROM grafana/grafana:13.4.1@sha256:5733544633c2af3000acf7cb689848aaa9a87f8562d15e3f27b3f0f1341263a7 AS plugins
USER root
ADD --checksum=sha256:f2eb7cc22d034009448ea6a97e715391dabcbd54b146ebf110d3ba2322396bfa https://github.com/VictoriaMetrics/victorialogs-datasource/releases/download/v0.36.1/victoriametrics-logs-datasource-v0.36.1.zip /tmp/logs.zip
RUN unzip -q /tmp/logs.zip -d /plugins && test -f /plugins/victoriametrics-logs-datasource/MANIFEST.txt
FROM grafana/grafana:13.4.1@sha256:5733544633c2af3000acf7cb689848aaa9a87f8562d15e3f27b3f0f1341263a7
COPY --from=plugins /plugins /opt/polysia-plugins
ENV GF_PATHS_PLUGINS=/opt/polysia-plugins
