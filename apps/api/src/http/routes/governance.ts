import type { FastifyInstance } from "fastify";
import type { Container } from "../../container";
import { z } from "zod";
import { Errors } from "@verakis/core";
import { hashPassword,requireRole } from "../auth";
import { publicUser } from "../../repositories/users";

const roles=z.enum(["admin","revops","cs_leadership","cs_manager","readonly"]);
const guard={preHandler:requireRole("admin")};
const base="/api/v1/workspace";
export function registerGovernance(app:FastifyInstance,c:Container) {
  app.get(base,async req=>{
    const {rows:[workspace]}=await c.pool.query("SELECT id,name FROM workspace_identity");
    const members=req.user?.role==="admin" ? (await c.repos.users.all()).map(u=>({...publicUser(u),enabled:u.enabled})) : [];
    return {...workspace,members};
  });
  app.patch(base,guard,async req=>{
    const {name}=z.object({name:z.string().trim().min(1).max(90)}).parse(req.body);
    await c.pool.query("UPDATE workspace_identity SET name=$1",[name]);
    await log(req.user!.id,"workspace.renamed",{name});
    return {name};
  });
  app.post(base+"/members",guard,async req=>{
    const input=z.object({name:z.string().trim().min(1).max(90),email:z.string().trim().email().toLowerCase(),
      password:z.string().min(14).refine(v=>Buffer.byteLength(v)<=72),role:roles}).strict().parse(req.body);
    if(await c.repos.users.findByEmail(input.email)) throw Errors.validation("This user already exists.");
    const u=await c.repos.users.create({email:input.email,name:input.name,role:input.role,passwordHash:hashPassword(input.password)});
    await log(req.user!.id,"member.created",{id:u.id,role:u.role});
    return publicUser(u);
  });
  app.patch(base+"/members/:id",guard,async req=>{
    const {id}=z.object({id:z.string().uuid()}).parse(req.params);
    if(id===req.user!.id) throw Errors.validation("Another administrator must change your own access.");
    const {role,enabled}=z.object({role:roles,enabled:z.boolean()}).strict().parse(req.body);
    const result=await c.pool.query("UPDATE users SET role=$2,enabled=$3 WHERE id=$1",[id,role,enabled]);
    if(!result.rowCount) throw Errors.notFound("User",id);
    await log(req.user!.id,"member.access_changed",{id,role,enabled});
    return {id};
  });
  async function log(actorId:string,action:string,inputs:Record<string,unknown>){
    await c.audit.record({actorType:"user",actorId,action,inputs,accountId:null,outputs:{workspace:c.workspaceId},
      approvalDecision:"not_required",outcome:"success",trigger:"manual"});
  }
}
