import React, { useState } from 'react';
import {
  Check, X, Users, HardDrive, Settings, Globe, FileText, Network
} from 'lucide-react';

import ConexaoServidorPanel from './ConexaoServidorPanel';
import PonteDgiPanel from './PonteDgiPanel';
import OperadoresPanel from './OperadoresPanel';
import PostgresUsagePanel from './PostgresUsagePanel';
import PostgresBackupPanel from './PostgresBackupPanel';
import AuditoriaPanel from './AuditoriaPanel';
import ReportLogoPanel from './ReportLogoPanel';
import { isSupervisor, type AuthUser } from '../lib/auth';
import AppLayout, { type SidebarItem } from '../components/layout/AppLayout';

type SettingsTab = 'usuarios' | 'ponte_dgi' | 'banco' | 'rede' | 'auditoria' | 'logo';

function abaInicialConfig(supervisorMode: boolean): SettingsTab {
  if (typeof window !== 'undefined') {
    const raw = new URLSearchParams(window.location.search).get('tab');
    if (supervisorMode && (raw === 'usuarios' || raw === 'ponte_dgi' || raw === 'banco' || raw === 'rede' || raw === 'auditoria' || raw === 'logo')) {
      return raw;
    }
    if (supervisorMode && (raw === 'erp' || raw === 'auditoria_produtos')) {
      return 'ponte_dgi';
    }
    if (!supervisorMode && (raw === 'rede' || raw === 'logo')) {
      return raw;
    }
  }
  return supervisorMode ? 'usuarios' : 'rede';
}

interface ConfiguracoesViewProps {
  currentUser: AuthUser | null;
  setView: (view: any) => void;
  message: { text: string; type: 'success' | 'error' } | null;
  setMessage: (msg: { text: string; type: 'success' | 'error' } | null) => void;
  /** general = operadores; supervisor = painel master completo */
  variant?: 'general' | 'supervisor';

  // SQL Server State & Actions
  sqlHost: string;
  setSqlHost: (val: string) => void;
  sqlPort: string;
  setSqlPort: (val: string) => void;
  sqlUser: string;
  setSqlUser: (val: string) => void;
  sqlPassword: string;
  setSqlPassword: (val: string) => void;
  sqlDatabase: string;
  setSqlDatabase: (val: string) => void;
  handleSaveSqlConfig: () => void;
  savingSql: boolean;
  handleSyncSqlDatabase: (mode?: 'incremental' | 'full') => void;
  syncingSql: boolean;
}

interface ErpSyncSchedule {
  ativo: boolean;
  horarios: string[];
  ultima_execucao?: string | null;
  proxima_execucao?: string | null;
  auto_audit_interval_minutes?: number;
}

export default function ConfiguracoesView({
  currentUser,
  setView,
  message,
  setMessage,
  sqlHost,
  setSqlHost,
  sqlPort,
  setSqlPort,
  sqlUser,
  setSqlUser,
  sqlPassword,
  setSqlPassword,
  sqlDatabase,
  setSqlDatabase,
  handleSaveSqlConfig,
  savingSql,
  handleSyncSqlDatabase,
  syncingSql,
  variant = 'general',
}: ConfiguracoesViewProps) {
  const supervisorMode = variant === 'supervisor' || isSupervisor(currentUser);
  const canEditInfra = isSupervisor(currentUser);
  const [currentTab, setCurrentTab] = useState<SettingsTab>(() => abaInicialConfig(supervisorMode));

  const sidebarItems: SidebarItem[] = supervisorMode
    ? [
        { id: 'usuarios', label: 'Usuários & Permissões', icon: Users, grupo: 'Sistema' },
        { id: 'ponte_dgi', label: 'Ponte DGI', icon: Network, grupo: 'Integrações' },
        { id: 'banco', label: 'Banco de Dados', icon: HardDrive, grupo: 'Infraestrutura' },
        { id: 'rede', label: 'Rede & Servidor', icon: Globe, grupo: 'Infraestrutura' },
        { id: 'auditoria', label: 'Auditoria & Logs', icon: FileText, grupo: 'Infraestrutura' },
        { id: 'logo', label: 'Identidade & Logo', icon: Settings, grupo: 'Identidade' },
      ]
    : [
        { id: 'rede', label: 'Rede & Servidor', icon: Globe },
        { id: 'logo', label: 'Identidade & Logo', icon: Settings },
      ];

  return (
    <AppLayout
      moduleTitle="Configurações Gerais"
      moduleSubtitle="Gestão de operadores, integrações (Ponte DGI), banco de dados e parâmetros do sistema"
      onBackToHub={() => setView('hub')}
      sidebarItems={sidebarItems}
      activeTab={currentTab}
      onTabChange={(id) => setCurrentTab(id as SettingsTab)}
    >
      <div className="w-full space-y-6">
        {/* Mensagem Toast */}
        {message && (
          <div className={`p-3.5 rounded-xl border text-xs font-bold flex items-center justify-between shadow-2xs ${
            message.type === 'success' ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-rose-50 text-rose-800 border-rose-200'
          }`}>
            <span className="flex items-center gap-2">
              {message.type === 'success' ? <Check className="h-4 w-4 text-emerald-600" /> : <X className="h-4 w-4 text-rose-600" />}
              {message.text}
            </span>
          </div>
        )}

        {!canEditInfra && supervisorMode && (
          <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-medium">
            Faça login como supervisor master para alterar configurações de infraestrutura e integrações.
          </div>
        )}

        {/* Aba Usuários */}
        {currentTab === 'usuarios' && (
          <OperadoresPanel currentUser={currentUser} setMessage={setMessage} />
        )}

        {/* Aba Integrações / Ponte DGI (Saúde, Chaves, Fila Outbox, Importações & Auditoria) */}
        {currentTab === 'ponte_dgi' && canEditInfra && (
          <PonteDgiPanel
            sqlHost={sqlHost}
            setSqlHost={setSqlHost}
            sqlPort={sqlPort}
            setSqlPort={setSqlPort}
            sqlUser={sqlUser}
            setSqlUser={setSqlUser}
            sqlPassword={sqlPassword}
            setSqlPassword={setSqlPassword}
            sqlDatabase={sqlDatabase}
            setSqlDatabase={setSqlDatabase}
            handleSaveSqlConfig={handleSaveSqlConfig}
            savingSql={savingSql}
            handleSyncSqlDatabase={handleSyncSqlDatabase}
            syncingSql={syncingSql}
            message={message}
            setMessage={setMessage}
          />
        )}

        {/* Aba Banco de Dados */}
        {currentTab === 'banco' && canEditInfra && (
          <>
            <PostgresUsagePanel setMessage={setMessage} />
            <PostgresBackupPanel setMessage={setMessage} />
          </>
        )}

        {/* Aba Rede & Servidor */}
        {currentTab === 'rede' && (
          <ConexaoServidorPanel
            isAdmin={canEditInfra}
            message={message}
            setMessage={setMessage}
          />
        )}

        {/* Aba Auditoria do Sistema */}
        {currentTab === 'auditoria' && canEditInfra && (
          <AuditoriaPanel setMessage={setMessage} />
        )}

        {/* Aba Identidade Visual & Logo */}
        {currentTab === 'logo' && (
          <ReportLogoPanel canUpload={canEditInfra} setMessage={setMessage} />
        )}
      </div>
    </AppLayout>
  );
}
