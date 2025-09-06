.PHONY: help init plan apply destroy validate fmt check clean status

# Default target
help: ## Show this help message
	@echo "Available targets:"
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | sort | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-15s\033[0m %s\n", $$1, $$2}'

# Terraform directory
TERRAFORM_DIR = terraform

# Check if terraform.tfvars exists
check-tfvars:
	@if [ ! -f $(TERRAFORM_DIR)/terraform.tfvars ]; then \
		echo "❌ terraform.tfvars not found!"; \
		echo "📝 Please copy terraform.tfvars.example to terraform.tfvars and fill in your values:"; \
		echo "   cp $(TERRAFORM_DIR)/terraform.tfvars.example $(TERRAFORM_DIR)/terraform.tfvars"; \
		exit 1; \
	fi

init: ## Initialize Terraform
	@echo "🚀 Initializing Terraform..."
	cd $(TERRAFORM_DIR) && terraform init

validate: init ## Validate Terraform configuration
	@echo "✅ Validating Terraform configuration..."
	cd $(TERRAFORM_DIR) && terraform validate

fmt: ## Format Terraform files
	@echo "🎨 Formatting Terraform files..."
	cd $(TERRAFORM_DIR) && terraform fmt -recursive

check: validate fmt ## Run validation and formatting checks
	@echo "🔍 Running Terraform checks..."
	cd $(TERRAFORM_DIR) && terraform fmt -check -recursive

plan: check-tfvars validate ## Create Terraform execution plan
	@echo "📋 Creating Terraform execution plan..."
	cd $(TERRAFORM_DIR) && terraform plan

apply: check-tfvars validate ## Apply Terraform configuration
	@echo "🚀 Applying Terraform configuration..."
	cd $(TERRAFORM_DIR) && terraform apply

apply-auto: check-tfvars validate ## Apply Terraform configuration without confirmation
	@echo "🚀 Applying Terraform configuration (auto-approve)..."
	cd $(TERRAFORM_DIR) && terraform apply -auto-approve

destroy: check-tfvars ## Destroy Terraform-managed infrastructure
	@echo "💥 Destroying Terraform-managed infrastructure..."
	cd $(TERRAFORM_DIR) && terraform destroy

destroy-auto: check-tfvars ## Destroy Terraform-managed infrastructure without confirmation
	@echo "💥 Destroying Terraform-managed infrastructure (auto-approve)..."
	cd $(TERRAFORM_DIR) && terraform destroy -auto-approve

status: ## Show Terraform state
	@echo "📊 Showing Terraform state..."
	cd $(TERRAFORM_DIR) && terraform show

output: ## Show Terraform outputs
	@echo "📤 Showing Terraform outputs..."
	cd $(TERRAFORM_DIR) && terraform output

refresh: check-tfvars ## Refresh Terraform state
	@echo "🔄 Refreshing Terraform state..."
	cd $(TERRAFORM_DIR) && terraform refresh

clean: ## Clean Terraform temporary files
	@echo "🧹 Cleaning Terraform temporary files..."
	rm -rf $(TERRAFORM_DIR)/.terraform
	rm -f $(TERRAFORM_DIR)/.terraform.lock.hcl
	rm -f $(TERRAFORM_DIR)/terraform.tfstate.backup

# Deployment workflow targets
setup: ## Setup terraform.tfvars from example
	@if [ ! -f $(TERRAFORM_DIR)/terraform.tfvars ]; then \
		echo "📝 Creating terraform.tfvars from example..."; \
		cp $(TERRAFORM_DIR)/terraform.tfvars.example $(TERRAFORM_DIR)/terraform.tfvars; \
		echo "✅ terraform.tfvars created. Please edit it with your values."; \
		echo "📝 Don't forget to set a unique bucket_name!"; \
	else \
		echo "✅ terraform.tfvars already exists."; \
	fi

deploy: setup init plan apply ## Complete deployment workflow
	@echo "🎉 Deployment complete!"
	@echo "🌐 Your website should be available at:"
	@cd $(TERRAFORM_DIR) && terraform output website_url

# Development helpers
dev-plan: ## Quick plan for development (skips some checks)
	cd $(TERRAFORM_DIR) && terraform plan

dev-apply: ## Quick apply for development (auto-approve)
	cd $(TERRAFORM_DIR) && terraform apply -auto-approve

# Update website content
update: ## Update website files and apply changes
	@echo "🔄 Updating website content..."
	cd $(TERRAFORM_DIR) && terraform apply -target=aws_s3_object.website_files -auto-approve
	@echo "🎉 Website content updated!"
