import { join } from "node:path";
import { type GrpcObject, loadPackageDefinition, type ServiceClientConstructor } from "@grpc/grpc-js";
import { loadSync } from "@grpc/proto-loader";

const protos = join(import.meta.dirname, "proto");
const { openshell } = loadPackageDefinition(
  loadSync("supervisor_middleware.proto", {
    includeDirs: [protos],
    keepCase: true,
    longs: Number,
    enums: String,
    oneofs: true,
  }),
) as { openshell: { middleware: { v1: GrpcObject } } };

export const contract = openshell.middleware.v1 as {
  SupervisorMiddleware: ServiceClientConstructor;
  HttpHooks: ServiceClientConstructor;
};
