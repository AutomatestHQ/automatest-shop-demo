# Stage 1: Build zero-dependency JAR with Temurin JDK 25 + Apache Maven 3.9.9
FROM eclipse-temurin:25-jdk-alpine AS build
ARG MAVEN_VERSION=3.9.9
RUN wget -qO- "https://archive.apache.org/dist/maven/maven-3/${MAVEN_VERSION}/binaries/apache-maven-${MAVEN_VERSION}-bin.tar.gz" \
    | tar -xz -C /opt \
    && ln -s "/opt/apache-maven-${MAVEN_VERSION}/bin/mvn" /usr/local/bin/mvn
WORKDIR /workspace
COPY pom.xml ./
COPY src ./src
RUN mvn -B -ntp clean package

# Stage 2: Minimal Temurin JRE 25 runtime
FROM eclipse-temurin:25-jre-alpine
WORKDIR /app
COPY --from=build /workspace/target/automatest-shop-demo.jar /app/automatest-shop-demo.jar
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/health || exit 1
ENTRYPOINT ["java", "-jar", "/app/automatest-shop-demo.jar"]
