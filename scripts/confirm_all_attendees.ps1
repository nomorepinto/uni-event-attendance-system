#Requires -Version 5.1
<#
.SYNOPSIS
  Admin-confirms every UNCONFIRMED attendee in the Cognito user pool so they can
  sign in without an email verification code (the sandbox email cap means the
  code never arrives anyway).

.DESCRIPTION
  Pages through all users, filters UserStatus == UNCONFIRMED, and calls
  AdminConfirmSignUp for each. Idempotent: already-confirmed accounts return
  NotAuthorizedException and are skipped. Reads COGNITO_USER_POOL_ID and
  AWS_REGION from the project .env unless overridden by parameters.

.PARAMETER UserPoolId   Override the pool id from .env.
.PARAMETER Region       Override the region from .env.
.PARAMETER DryRun       List who WOULD be confirmed without confirming them.

.EXAMPLE
  powershell -File scripts\confirm_all_attendees.ps1
  powershell -File scripts\confirm_all_attendees.ps1 -DryRun
#>
[CmdletBinding()]
param(
  [string]$UserPoolId,
  [string]$Region,
  [switch]$DryRun
)

$ErrorActionPreference = "Stop"

function Read-EnvValue([string]$name) {
  $envPath = Join-Path $PSScriptRoot "..\.env"
  if (-not (Test-Path $envPath)) { return $null }
  foreach ($line in Get-Content $envPath) {
    $t = $line.Trim()
    if (-not $t -or $t.StartsWith("#")) { continue }
    $idx = $t.IndexOf("=")
    if ($idx -lt 1) { continue }
    $key = $t.Substring(0, $idx).Trim()
    if ($key -ne $name) { continue }
    $val = $t.Substring($idx + 1).Trim()
    if ($val.Length -ge 2 -and (($val[0] -eq '"' -and $val[-1] -eq '"') -or ($val[0] -eq "'" -and $val[-1] -eq "'"))) {
      $val = $val.Substring(1, $val.Length - 2)
    }
    return $val
  }
  return $null
}

if (-not $UserPoolId) { $UserPoolId = Read-EnvValue "COGNITO_USER_POOL_ID" }
if (-not $Region)     { $Region     = Read-EnvValue "AWS_REGION" }
if (-not $UserPoolId) { throw "COGNITO_USER_POOL_ID not found in .env and not passed via -UserPoolId" }
if (-not $Region)     { $Region = "ap-southeast-1" }

Write-Host "User pool : $UserPoolId"
Write-Host "Region    : $Region"
Write-Host "Dry run   : $DryRun"
Write-Host ""

# Auto-paginated list of unconfirmed usernames (the pool issues UUID usernames).
$unconfirmed = @()
$token = $null
do {
  if ($token) {
    $page = aws cognito-idp list-users --user-pool-id $UserPoolId --region $Region `
      --limit 60 --pagination-token $token --output json
  } else {
    $page = aws cognito-idp list-users --user-pool-id $UserPoolId --region $Region `
      --limit 60 --output json
  }
  if ($LASTEXITCODE -ne 0) { throw "list-users failed" }
  $obj = $page | ConvertFrom-Json
  $unconfirmed += @($obj.Users | Where-Object { $_.UserStatus -eq "UNCONFIRMED" })
  $token = $obj.NextPaginationToken
} while ($token)

if ($unconfirmed.Count -eq 0) {
  Write-Host "No UNCONFIRMED attendees found. Nothing to do."
  return
}

Write-Host "Found $($unconfirmed.Count) UNCONFIRMED attendee(s):" -ForegroundColor Cyan
$confirmed = 0
$skipped = 0
$failed = 0
foreach ($u in $unconfirmed) {
  $email = ($u.Attributes | Where-Object { $_.Name -eq "email" }).Value
  if ($DryRun) {
    Write-Host ("  [dry-run] {0}  ({1})" -f $u.Username, $email)
    continue
  }
  try {
    aws cognito-idp admin-confirm-sign-up --user-pool-id $UserPoolId --region $Region `
      --username $u.Username --output json 2>&1 | Out-Null
    if ($LASTEXITCODE -eq 0) {
      Write-Host ("  confirmed : {0}  ({1})" -f $u.Username, $email) -ForegroundColor Green
      $confirmed++
    } else {
      Write-Host ("  skipped   : {0}  ({1})" -f $u.Username, $email) -ForegroundColor Yellow
      $skipped++
    }
  } catch {
    Write-Host ("  FAILED    : {0}  ({1}) -> {2}" -f $u.Username, $email, $_.Exception.Message) -ForegroundColor Red
    $failed++
  }
}

if (-not $DryRun) {
  Write-Host ""
  Write-Host "Done. confirmed=$confirmed skipped=$skipped failed=$failed" -ForegroundColor Cyan
}
