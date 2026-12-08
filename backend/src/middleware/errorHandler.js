import {ZodError} from "zod";
import { AppError } from "../utils/AppError.js";
import { sendError } from "../utils/response.js";


export function errorHandler(err, req, res, next) {
    if (err instanceof ZodError) {
    const details = err.issues.map((issue) => ({
        field: issue.path.join(".") || "body",
        message: issue.message,
    }));
    return sendError(res, 400, "VALIDATION_ERROR", "Validation failed", details);
    }
  
    if (err instanceof AppError) {
        return sendError(res, err.statusCode, err.code, err.message, err.details);
    }

    if(err instanceof SyntaxError && err.status === 400 && "body" in err){
        return sendError(res, 400, "INVALID_JSON", "Malformed JSON in request body");
    }

    if(err.type === "entity.too.large"){
      return sendError(res, 413, "PAYLOAD_TOO_LARGE", "Payload exceeds 1MB limit") ; 
    }

    if(err.code==="22P02"){
        return sendError(res, 400, "INVALID_INPUT", "Invalid database input format")
    }

    if(err.code==="23505"){
        return sendError(res, 409, "CONFLICT", "Resource already exists");
    }

    if(err.code==="ECONNREFUSED" || err.code==="57P01"){
        return sendError(res, 503, "DATABASE_UNAVAILABLE", "Service Unavailable");
    }

    console.error("Unhandled Error:", err);
    return sendError(res, 500, "INTERNAL_ERROR", "An unexpected server error occurred");
}