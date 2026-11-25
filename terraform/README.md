# Terraform AWS Static Website Deployment

This directory contains Terraform configuration to deploy your static website to AWS using S3 and CloudFront.

## Architecture

The infrastructure includes:
- **S3 Bucket**: Hosts your static website files
- **CloudFront Distribution**: CDN for global content delivery and HTTPS
- **CloudFront Access Logs**: Tracks all visitor requests with detailed information
- **S3 Logs Bucket**: Stores CloudFront access logs with automatic lifecycle management
- **Route53 Record**: (Optional) Custom domain configuration
- **SSL Certificate**: (Optional) HTTPS support for custom domains

## Prerequisites

1. **AWS CLI configured** with appropriate credentials
2. **Terraform installed** (version >= 1.0)
3. **Make** (for using the Makefile commands)

### AWS Permissions Required

Your AWS credentials need the following permissions:
- S3: Full access to create and manage buckets
- CloudFront: Full access to create and manage distributions
- Route53: (Optional) Access to manage DNS records
- ACM: (Optional) Access to SSL certificates

## State

State is kept in S3, in `s3://lisitsyn-me-terraform-state/terraform.tfstate`
(us-east-1), with S3 native locking (`use_lockfile`). The bucket is private,
versioned and encrypted, and was created by hand, outside this configuration.
`terraform init` connects to it; `terraform.tfvars` stays local.

## Quick Start

1. **Setup configuration**:
   ```bash
   make setup
   ```
   This creates `terraform.tfvars` from the example file.

2. **Edit terraform.tfvars**:
   ```bash
   # Required: Set a globally unique bucket name
   bucket_name = "your-unique-bucket-name-2024"
   
   # Optional: Configure custom domain
   # domain_name = "yourdomain.com"
   # hosted_zone_id = "Z1234567890ABC"
   # ssl_certificate_arn = "arn:aws:acm:us-east-1:123456789012:certificate/..."
   ```

3. **Deploy**:
   ```bash
   make deploy
   ```

4. **Update the site** after committing changes:
   ```bash
   make update
   ```
   This runs `tools/deploy.sh`: it uploads the site files through Terraform, clears the CloudFront cache and checks every file served live matches the commit.

## Configuration Options

### Required Variables

- `bucket_name`: Globally unique S3 bucket name
- `domain_name`: Domain name of the website

### Optional Variables

- `aws_region`: AWS region (default: us-east-1)
- `redirect_domain_names`: Other names, such as `www.lisitsyn.me`, that answer with a 301 redirect to `domain_name` (default: none)
- `hosted_zone_id`: Route53 hosted zone ID, for an A record (optional)
- `cloudfront_price_class`: CloudFront price class (default: PriceClass_100)

### Certificate, redirects and headers

Terraform makes the ACM certificate (`aws_acm_certificate.website`) for
`domain_name` and `redirect_domain_names`. DNS for lisitsyn.me is at
Namecheap, so after a change to the names:

1. `terraform apply -target=aws_acm_certificate.website`, then
   `terraform output certificate_validation_records`.
2. Add those CNAME records at Namecheap, and a CNAME from each redirect
   name to `terraform output -raw cloudfront_domain_name`.
3. `terraform apply`. It waits until ACM has validated the certificate.

A CloudFront function (`aws_cloudfront_function.redirect`) redirects
every other name to `domain_name`, keeping the path and query. A
response headers policy adds HSTS, a Content-Security-Policy and other
security headers; a page that loads from a new origin needs it added to
the policy. The cache policy compresses with Brotli and gzip.

### CloudFront Price Classes

- `PriceClass_100`: US, Canada, Europe (cheapest)
- `PriceClass_200`: US, Canada, Europe, Asia, Middle East, Africa
- `PriceClass_All`: All edge locations (most expensive)

## Custom Domain Setup

To use a custom domain, you need to set up Route53 hosted zone, SSL certificate, and configure DNS. Here's the complete process:

### Step 1: Set up Route53 Hosted Zone

#### Option A: Domain registered with Route53
If your domain is already registered with Route53, a hosted zone is automatically created.

#### Option B: Domain registered elsewhere (Route53 DNS)
If your domain is registered with another provider (GoDaddy, Namecheap, etc.) but you want to use Route53 for DNS:

1. **Create a hosted zone in Route53**:
   ```bash
   aws route53 create-hosted-zone \
     --name yourdomain.com \
     --caller-reference $(date +%s)
   ```

2. **Update your domain's nameservers** at your registrar to point to the Route53 nameservers (you'll get these from the hosted zone creation output).

#### Option C: Domain registered elsewhere (Keep existing DNS)
If your domain is registered with another provider and you want to keep using their DNS (like Namecheap), you don't need Route53. Instead, you'll point your domain directly to CloudFront using DNS records at your registrar.

#### Option D: Transfer domain to Route53
You can transfer your domain registration to Route53 for easier management:
```bash
aws route53domains transfer-domain \
  --domain-name yourdomain.com \
  --duration-in-years 1 \
  --admin-contact file://admin-contact.json \
  --registrant-contact file://registrant-contact.json \
  --tech-contact file://tech-contact.json
```

### Step 2: Get your hosted_zone_id

There are several ways to find your hosted zone ID:

#### Method 1: AWS CLI (Recommended)
```bash
# List all hosted zones
aws route53 list-hosted-zones

# Filter by domain name
aws route53 list-hosted-zones-by-name --dns-name yourdomain.com

# Get just the ID (using jq)
aws route53 list-hosted-zones-by-name --dns-name yourdomain.com \
  --query 'HostedZones[0].Id' --output text | sed 's|/hostedzone/||'
```

#### Method 2: AWS Console
1. Go to Route53 in AWS Console
2. Click "Hosted zones"
3. Find your domain
4. The hosted zone ID is displayed in the list (format: Z1234567890ABC)

#### Method 3: Terraform data source (Alternative approach)
Instead of hardcoding the hosted zone ID, you can look it up dynamically:

Add this to your `main.tf`:
```hcl
data "aws_route53_zone" "main" {
  count = var.domain_name != "" ? 1 : 0
  name  = var.domain_name
}

# Then use: data.aws_route53_zone.main[0].zone_id instead of var.hosted_zone_id
```

### Step 3: Create SSL Certificate

**Important**: SSL certificates for CloudFront must be created in the `us-east-1` region.

```bash
# Request certificate
aws acm request-certificate \
  --domain-name yourdomain.com \
  --subject-alternative-names "*.yourdomain.com" \
  --validation-method DNS \
  --region us-east-1

# Get certificate ARN
aws acm list-certificates --region us-east-1
```

### Step 4: Validate SSL Certificate

After requesting the certificate, you need to validate domain ownership:

1. **Get validation records**:
   ```bash
   aws acm describe-certificate \
     --certificate-arn "arn:aws:acm:us-east-1:123456789012:certificate/..." \
     --region us-east-1
   ```

2. **Add CNAME records to Route53** (or do this automatically with Terraform):
   ```bash
   aws route53 change-resource-record-sets \
     --hosted-zone-id Z1234567890ABC \
     --change-batch file://validation-record.json
   ```

### Step 5: Update terraform.tfvars

```bash
domain_name = "yourdomain.com"
hosted_zone_id = "Z1234567890ABC"  # From Step 2
ssl_certificate_arn = "arn:aws:acm:us-east-1:123456789012:certificate/..."  # From Step 3
```

### Complete Example with Real Values

Here's what your `terraform.tfvars` might look like:

```bash
# Required
bucket_name = "my-awesome-website-2024"

# Custom domain setup
domain_name = "example.com"
hosted_zone_id = "Z2FDTNDATAQYW2"  # Your actual hosted zone ID
ssl_certificate_arn = "arn:aws:acm:us-east-1:123456789012:certificate/12345678-1234-1234-1234-123456789012"

# Optional
aws_region = "us-east-1"
cloudfront_price_class = "PriceClass_100"
```

### Troubleshooting Route53 Setup

#### Common Issues:

1. **"Hosted zone not found"**
   - Verify the domain name is correct
   - Check that the hosted zone exists: `aws route53 list-hosted-zones`

2. **"Certificate not found"**
   - Ensure certificate is in `us-east-1` region
   - Verify certificate is validated (status: ISSUED)

3. **DNS propagation delays**
   - DNS changes can take up to 48 hours to propagate globally
   - Use `dig` or `nslookup` to check DNS resolution

4. **Permission errors**
   - Ensure your AWS credentials have Route53 permissions:
     - `route53:ListHostedZones`
     - `route53:GetHostedZone`
     - `route53:ChangeResourceRecordSets`

#### Useful Commands:

```bash
# Check DNS resolution
dig yourdomain.com
nslookup yourdomain.com

# Check nameservers
dig NS yourdomain.com

# Test SSL certificate
openssl s_client -connect yourdomain.com:443 -servername yourdomain.com

# Check Route53 records
aws route53 list-resource-record-sets --hosted-zone-id Z1234567890ABC
```

## Setting up DNS with Namecheap (Alternative to Route53)

If your domain is registered with Namecheap and you prefer to keep using their DNS instead of Route53, you can point your domain directly to CloudFront. This approach is simpler and doesn't require Route53 setup.

### Prerequisites

1. **Deploy without custom domain first**:
   ```bash
   # In terraform.tfvars, comment out or remove:
   # domain_name = "yourdomain.com"
   # hosted_zone_id = "..."
   # ssl_certificate_arn = "..."
   
   # Deploy with just the bucket name
   bucket_name = "your-unique-bucket-name-2024"
   ```

2. **Get your CloudFront domain name**:
   ```bash
   # After deployment, get the CloudFront domain
   terraform output cloudfront_domain_name
   # Example output: d1234567890abc.cloudfront.net
   ```

### Step-by-Step Namecheap DNS Setup

#### Step 1: Access Namecheap DNS Management

1. Log in to your Namecheap account
2. Go to "Domain List" in your dashboard
3. Click "Manage" next to your domain
4. Go to the "Advanced DNS" tab

#### Step 2: Create DNS Records

**Important**: The record type depends on what Namecheap supports for your domain.

**For root domain (yourdomain.com):**

*Option A: ALIAS Record (Preferred if available)*
- **Type**: ALIAS Record
- **Host**: @
- **Value**: `d1234567890abc.cloudfront.net` (your CloudFront domain)
- **TTL**: Automatic (or 300 seconds)

*Option B: CNAME Record (if ALIAS not available)*
- **Type**: CNAME Record
- **Host**: @
- **Value**: `d1234567890abc.cloudfront.net` (your CloudFront domain)
- **TTL**: Automatic (or 300 seconds)

**For www subdomain (www.yourdomain.com):**
- **Type**: CNAME Record  
- **Host**: www
- **Value**: `d1234567890abc.cloudfront.net` (your CloudFront domain)
- **TTL**: Automatic (or 300 seconds)

#### Step 3: Remove Conflicting Records

Make sure to remove any existing conflicting records:
- Remove existing A records for @ and www
- Remove existing CNAME records for @ and www
- Keep MX records (for email) if you have them

#### Step 4: SSL Certificate Setup

Since you're not using Route53, you'll need to handle SSL differently:

**Option A: Use CloudFront default certificate (Recommended for testing)**
- Your site will be accessible via `https://d1234567890abc.cloudfront.net`
- No custom domain SSL needed initially

**Option B: Request ACM certificate with DNS validation**
1. **Request certificate**:
   ```bash
   aws acm request-certificate \
     --domain-name yourdomain.com \
     --subject-alternative-names "*.yourdomain.com" \
     --validation-method DNS \
     --region us-east-1
   ```

2. **Get validation records**:
   ```bash
   aws acm describe-certificate \
     --certificate-arn "arn:aws:acm:us-east-1:123456789012:certificate/..." \
     --region us-east-1
   ```

3. **Add validation CNAME records in Namecheap**:
   - **Type**: CNAME Record
   - **Host**: `_abc123def456ghi789` (from validation record)
   - **Value**: `_xyz789abc123def456.validation.acm.amazonaws.com` (from validation record)
   - **TTL**: Automatic

4. **Wait for validation** (can take 5-30 minutes):
   ```bash
   aws acm describe-certificate \
     --certificate-arn "arn:aws:acm:us-east-1:123456789012:certificate/..." \
     --region us-east-1 \
     --query 'Certificate.Status'
   ```

5. **Update Terraform with certificate**:
   ```bash
   # In terraform.tfvars
   domain_name = "yourdomain.com"
   ssl_certificate_arn = "arn:aws:acm:us-east-1:123456789012:certificate/..."
   # Leave hosted_zone_id empty since we're not using Route53
   ```

6. **Redeploy**:
   ```bash
   terraform apply
   ```

### DNS Propagation and Testing

#### Check DNS Propagation
```bash
# Check if DNS is working
dig yourdomain.com
nslookup yourdomain.com

# Check from different locations
# Use online tools like whatsmydns.net or dnschecker.org
```

#### Test Your Website
```bash
# Test HTTP redirect to HTTPS
curl -I http://yourdomain.com

# Test HTTPS
curl -I https://yourdomain.com

# Test with browser
open https://yourdomain.com
```

### CNAME vs ALIAS: Which Should You Use?

#### Understanding the Difference

**CNAME (Canonical Name)**
- Standard DNS record type supported by all DNS providers
- Cannot be used for root domains (apex domains) according to DNS standards
- Can cause issues with email (MX records) when used on root domain
- Works perfectly for subdomains like `www`

**ALIAS (also called ANAME or CNAME Flattening)**
- Non-standard record type that acts like CNAME but works for root domains
- Resolves to IP addresses behind the scenes
- Compatible with other record types (MX, TXT, etc.)
- Not supported by all DNS providers

#### What Namecheap Supports

Namecheap supports both, but the availability depends on your domain:

1. **Check what's available**: Log into Namecheap Advanced DNS and see what record types are offered
2. **Most domains**: Support both CNAME and ALIAS
3. **Some domains**: May only support CNAME

#### Recommendation for Your Setup

**For Root Domain (@):**
- ✅ **Use ALIAS if available** - Better performance and compatibility
- ⚠️ **Use CNAME if ALIAS not available** - Will work but may have limitations

**For Subdomains (www):**
- ✅ **Always use CNAME** - Standard and works perfectly

### Namecheap DNS Record Examples

**Option A: Using ALIAS (Preferred)**
| Type  | Host | Value                           | TTL       |
|-------|------|---------------------------------|-----------|
| ALIAS | @    | d1234567890abc.cloudfront.net  | Automatic |
| CNAME | www  | d1234567890abc.cloudfront.net  | Automatic |

**Option B: Using CNAME (Fallback)**
| Type  | Host | Value                           | TTL       |
|-------|------|---------------------------------|-----------|
| CNAME | @    | d1234567890abc.cloudfront.net  | Automatic |
| CNAME | www  | d1234567890abc.cloudfront.net  | Automatic |

**Optional validation records (if using custom SSL):**
| Type  | Host                    | Value                                           | TTL       |
|-------|-------------------------|-------------------------------------------------|-----------|
| CNAME | _abc123def456ghi789     | _xyz789abc123def456.validation.acm.amazonaws.com | Automatic |

#### Potential Issues and Solutions

**If using CNAME for root domain:**

1. **Email delivery issues**: If you have MX records for email, CNAME on @ may conflict
   - **Solution**: Use ALIAS instead, or set up email on a subdomain

2. **DNS resolution delays**: CNAME requires an additional DNS lookup
   - **Solution**: Use ALIAS for better performance

3. **Some services may not work**: Certain services expect A records for root domains
   - **Solution**: Use ALIAS or contact Namecheap support

**Testing which works better:**

```bash
# Test ALIAS resolution (should return IP addresses)
dig yourdomain.com A

# Test CNAME resolution (should return CloudFront domain, then resolve to IPs)
dig yourdomain.com CNAME

# Check response times
time dig yourdomain.com
```

### Troubleshooting Namecheap DNS

#### Common Issues:

1. **"This site can't be reached"**
   - Wait for DNS propagation (up to 48 hours, usually 5-15 minutes)
   - Check DNS with `dig yourdomain.com`
   - Verify CloudFront domain is correct

2. **SSL certificate errors**
   - Ensure certificate includes your domain name
   - Check certificate status: `aws acm list-certificates --region us-east-1`
   - Verify validation CNAME records are correct

3. **Redirect loops**
   - Check CloudFront behavior settings
   - Ensure you're not redirecting HTTPS to HTTP

4. **404 errors**
   - Verify S3 bucket has index.html
   - Check CloudFront default root object setting

#### Useful Commands:

```bash
# Check what DNS servers are being used
dig NS yourdomain.com

# Check DNS from specific server
dig @8.8.8.8 yourdomain.com

# Check SSL certificate
openssl s_client -connect yourdomain.com:443 -servername yourdomain.com

# Test from different locations
curl -H "Host: yourdomain.com" https://d1234567890abc.cloudfront.net
```

### Advantages of Using Namecheap DNS

- **Simpler setup**: No need to configure Route53
- **Cost savings**: No Route53 hosted zone fees ($0.50/month)
- **Familiar interface**: Use Namecheap's DNS management
- **Integrated management**: Domain and DNS in one place

### Disadvantages

- **Manual SSL validation**: Need to manually add validation records
- **Less automation**: Can't use Terraform to manage DNS records
- **Limited advanced features**: No Route53 health checks, geolocation routing, etc.

## Available Make Commands

### Basic Operations
- `make help`: Show available commands
- `make init`: Initialize Terraform
- `make plan`: Create execution plan
- `make apply`: Apply changes
- `make destroy`: Destroy infrastructure

### Workflow Commands
- `make setup`: Create terraform.tfvars from example
- `make deploy`: Complete deployment (setup + init + plan + apply)
- `make update`: Update website files only

### Development
- `make validate`: Validate configuration
- `make fmt`: Format Terraform files
- `make check`: Run validation and formatting
- `make status`: Show current state
- `make output`: Show outputs

### Maintenance
- `make clean`: Clean temporary files
- `make refresh`: Refresh state

## File Structure

```
terraform/
├── main.tf                    # Main Terraform configuration
├── variables.tf               # Variable definitions
├── outputs.tf                 # Output definitions
├── terraform.tfvars.example   # Example configuration
├── terraform.tfvars          # Your configuration (created by make setup)
└── README.md                 # This file
```

## Deployment Process

1. **Initialization**: `terraform init` downloads providers
2. **Planning**: `terraform plan` shows what will be created
3. **Application**: `terraform apply` creates resources
4. **File Upload**: Website files are uploaded to S3
5. **CDN Setup**: CloudFront distribution is configured

### Files Deployed to S3

The Terraform configuration only deploys the following files to your S3 bucket:
- **HTML files**: `*.html` (index.html, etc.)
- **Assets directory**: `assets/**` (images, fonts, etc.)
- **CSS directory**: `css/**` (stylesheets)

**Excluded from deployment**:
- `terraform/` directory (Terraform configuration files)
- `.git/` directory (Git repository files)
- `Makefile` (build configuration)
- `*.md` files (documentation)
- `*.tf`, `*.tfvars`, `*.tfstate` files (Terraform files)

## Updating Website Content

After making changes to your website files:

```bash
make update
```

This will upload only the changed files to S3. CloudFront may take a few minutes to propagate changes.

## Visitor Logging

CloudFront access logs are automatically enabled and will capture detailed information about every visitor request, including:

- **Date and Time**: When the request was made
- **Client IP**: Visitor's IP address
- **Request Method**: GET, POST, etc.
- **URI**: Requested path and query parameters
- **Status Code**: HTTP response code (200, 404, etc.)
- **Bytes Sent**: Size of response
- **Referrer**: Where the visitor came from
- **User Agent**: Browser and device information
- **Edge Location**: CloudFront edge server that served the request
- **Request Time**: How long the request took to process

### Accessing Logs

Logs are stored in the S3 bucket `{your-bucket-name}-logs` under the `cloudfront-logs/` prefix. You can access them via:

```bash
# List log files
aws s3 ls s3://your-bucket-name-logs/cloudfront-logs/ --recursive

# Download logs for analysis
aws s3 sync s3://your-bucket-name-logs/cloudfront-logs/ ./logs/

# View recent logs
aws s3 cp s3://your-bucket-name-logs/cloudfront-logs/latest-file.gz - | gunzip
```

### Log Format

CloudFront logs are in W3C Extended Log Format with tab-separated values. Each line represents one request. For detailed field descriptions, see [AWS CloudFront Log Format Documentation](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/AccessLogs.html#LogFileFormat).

### Log Retention

- Logs are automatically deleted after **90 days** to manage storage costs
- Log versioning is enabled for accidental deletion protection
- Old versions are deleted after **30 days**

## Costs

Estimated monthly costs (us-east-1, minimal traffic):
- S3 website bucket: ~$0.50
- S3 logs bucket: ~$0.10-$1.00 (depending on traffic)
- CloudFront: ~$1.00 (first 1TB free)
- Route53 hosted zone: $0.50 (if using custom domain)

## Troubleshooting

### Common Issues

1. **Bucket name already exists**: Choose a different, globally unique bucket name
2. **SSL certificate not found**: Ensure certificate is in us-east-1 region
3. **Route53 permissions**: Ensure AWS credentials have Route53 access
4. **CloudFront propagation**: Changes can take 5-15 minutes to propagate

### Useful Commands

```bash
# Check bucket contents
aws s3 ls s3://your-bucket-name --recursive

# Invalidate CloudFront cache
aws cloudfront create-invalidation \
  --distribution-id YOUR_DISTRIBUTION_ID \
  --paths "/*"

# Check certificate status
aws acm list-certificates --region us-east-1
```

## Security Notes

- S3 bucket is configured for public read access (required for website hosting)
- CloudFront enforces HTTPS redirects
- All resources are tagged for easy management
- Bucket versioning is enabled for file recovery

## Cleanup

To destroy all resources:

```bash
make destroy
```

**Warning**: This will permanently delete your S3 bucket and all files!

## Support

For issues with:
- Terraform: Check [Terraform AWS Provider docs](https://registry.terraform.io/providers/hashicorp/aws/latest/docs)
- AWS Services: Check [AWS Documentation](https://docs.aws.amazon.com/)
- This configuration: Review the Terraform files in this directory
