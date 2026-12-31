# Stage 1: Build zero-dependency JAR with digest-pinned Temurin JDK 25 + pinned Apache Maven 3.9.9
FROM eclipse-temurin:25-jdk-alpine@sha256:22edbb1021420ae6e248519d1af07577742314d67d4c60fcbb2e285b7e47fa78 AS build
ARG MAVEN_VERSION=3.9.9
ARG MAVEN_SHA512=a555254d6b53d267965a3404ecb14e53c3827c09c3b94b5678835887ab404556bfaf78dcfe03ba76fa2508649dca8531c74bca4d5846513522404d48e8c4ac8b
RUN wget -qO /tmp/apache-maven.tar.gz "https://archive.apache.org/dist/maven/maven-3/${MAVEN_VERSION}/binaries/apache-maven-${MAVEN_VERSION}-bin.tar.gz" \
    && echo "${MAVEN_SHA512}  /tmp/apache-maven.tar.gz" | sha512sum -c - \
    && tar -xzf /tmp/apache-maven.tar.gz -C /opt \
    && rm -f /tmp/apache-maven.tar.gz \
    && ln -s "/opt/apache-maven-${MAVEN_VERSION}/bin/mvn" /usr/local/bin/mvn
WORKDIR /workspace
COPY pom.xml locator-contract.json ./
COPY src ./src
RUN mvn -B -ntp clean verify

# Stage 2: Minimal digest-pinned Temurin JRE 25 runtime (unprivileged non-root UID 10001)
FROM eclipse-temurin:25-jre-alpine@sha256:69c2a26e9894016e274c880fa542956d005b3755f84db765145185e87405bd89
LABEL org.opencontainers.image.title="Automatest Demo Shop" \
      org.opencontainers.image.description="Zero-dependency Java 25 localStorage-only shopping web app testbed" \
      org.opencontainers.image.source="https://github.com/AutomatestHQ/automatest-shop-demo" \
      org.opencontainers.image.licenses="MIT"
RUN addgroup -S -g 10001 app \
    && adduser -S -D -H -s /sbin/nologin -u 10001 -G app app \
    && mkdir -p /app \
    && chown root:app /app \
    && chmod 0550 /app
WORKDIR /app
COPY --chown=root:app --chmod=0440 --from=build /workspace/target/automatest-shop-demo.jar /app/automatest-shop-demo.jar
USER 10001:10001
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- --timeout=2 "http://127.0.0.1:${PORT:-8080}/health" >/dev/null || exit 1
ENTRYPOINT ["java", "-XX:-UsePerfData", "-jar", "/app/automatest-shop-demo.jar"]
