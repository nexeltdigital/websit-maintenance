#!/usr/bin/env bash
set -euo pipefail
echo "== NWMA Hostinger Diagnose =="
echo "node: $(node -v 2>/dev/null || echo missing)"
echo "npm:  $(npm -v 2>/dev/null || echo missing)"
echo
echo "== Env presence (values hidden) =="
for k in NODE_ENV APP_URL DATABASE_URL REDIS_URL AUTH_SECRET APP_ENCRYPTION_KEY; do
  if [ -n "${!k:-}" ]; then echo "$k=set"; else echo "$k=MISSING"; fi
done
echo
echo "== DB check =="
node -e "require('dotenv/config'); const {PrismaClient}=require('@prisma/client'); const p=new PrismaClient(); p.\$queryRawUnsafe('SELECT 1 as ok').then(r=>{console.log('db=ok',r); return p.\$disconnect();}).catch(e=>{console.error('db=error',e.message); process.exit(1);})" || true
echo
echo "== Redis check =="
node -e "require('dotenv/config'); const Redis=require('ioredis'); const r=new Redis(process.env.REDIS_URL,{maxRetriesPerRequest:1,connectTimeout:5000}); r.ping().then(x=>{console.log('redis=',x); r.disconnect();}).catch(e=>{console.error('redis=error',e.message); try{r.disconnect()}catch{} process.exit(1);})" || true
echo
echo "== User count =="
node -e "require('dotenv/config'); const {PrismaClient}=require('@prisma/client'); const p=new PrismaClient(); p.user.count().then(c=>{console.log('users=',c); return p.\$disconnect();}).catch(e=>{console.error('user_count_error',e.message); process.exit(1);})" || true
echo
echo "== Recent scans =="
node -e "require('dotenv/config'); const {PrismaClient}=require('@prisma/client'); const p=new PrismaClient(); p.scan.findMany({orderBy:{createdAt:'desc'},take:5,select:{id:true,status:true,createdAt:true,currentStep:true,error:true}}).then(r=>{console.log(JSON.stringify(r,null,2)); return p.\$disconnect();}).catch(e=>{console.error('scan_error',e.message); process.exit(1);})" || true
echo
echo "== Process hint =="
echo "Web app should run: npm run start"
echo "Worker should run:  npm run worker"
